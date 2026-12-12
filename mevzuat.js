// Mevzuat → Hüküm → Sürüm: tanımlar, toplu oluşturma ve dava istatistikleri
import {
  collection, doc, getDoc, getDocs, addDoc, updateDoc, deleteDoc, query, where, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  db, state, $, $$, esc, yazabilir, yoneticiMi, tarihGoster, gunEkle, YAYIM_TURLERI,
  olusturmaIzi, guncellemeIzi, gunlukYaz, mesajGoster, formAc, onayla,
  hedefAnahtari, sonucSinifi, sonucRozet, asamaRozet, kararSirala, sonDurumHesapla, kesinlesmisMi
} from "./core.js";

// ====================================================================
// ORTAK YARDIMCILAR (davalar.js de kullanır)
// ====================================================================
export function yayimBilgisi(m) {
  return { tur: m.yayimTuru || "RG", tarih: m.yayimTarihi || m.rgTarih || "", sayi: m.yayimSayisi || m.rgSayi || "" };
}
export function yayimKisa(m) {
  const y = yayimBilgisi(m);
  return `${y.tur} ${tarihGoster(y.tarih)}${y.sayi ? "/" + y.sayi : ""}`;
}
export const mevzuatAdi = (m) => (m ? `${m.ad} (${yayimKisa(m)})` : "");
export const mevzuatYururluk = (m) => m.yururlukTarihi || yayimBilgisi(m).tarih || "";

export function hukumEtiketi(h) {
  let s = "m. " + (h.madde || "?");
  if (h.fikra) s += "/" + h.fikra;
  if (h.bent) s += "-(" + h.bent + ")";
  return s;
}
export const surumEtiketi = (s) => (s ? `${s.sira}. sürüm · ${tarihGoster(s.baslangic)} – ${s.bitis ? tarihGoster(s.bitis) : "…"}` : "—");

// "Geçici 3", "ek 1", "7" → eşleştirme anahtarı
export function maddeNormal(madde) {
  return String(madde || "").trim().toLocaleLowerCase("tr").replace(/\s+/g, " ").replace("gecici", "geçici");
}
function maddeAnahtar(madde) {
  const m = maddeNormal(madde);
  let grup = 0;
  if (m.startsWith("ek")) grup = 1;
  else if (m.startsWith("geçici")) grup = 2;
  const num = parseInt(m.replace(/[^0-9]/g, ""), 10);
  return [grup, Number.isNaN(num) ? 9999 : num, m];
}
export function hukumSirala(a, b) {
  const ka = maddeAnahtar(a.madde), kb = maddeAnahtar(b.madde);
  for (let i = 0; i < 3; i++) { if (ka[i] < kb[i]) return -1; if (ka[i] > kb[i]) return 1; }
  const fa = parseInt(a.fikra, 10) || 0, fb = parseInt(b.fikra, 10) || 0;
  if (fa !== fb) return fa - fb;
  return String(a.bent || "").localeCompare(String(b.bent || ""), "tr");
}

// "5, 7, 9-12, 15/2, 15/3-a, Geçici 3, Ek 1" → parçalar
export function maddeListesiAyristir(metin) {
  const parcalar = [], hatalar = [];
  const gorulen = new Set();
  const ekle = (madde, fikra = "", bent = "") => {
    const k = `${maddeNormal(madde)}|${fikra}|${bent}`;
    if (gorulen.has(k)) return;
    gorulen.add(k);
    parcalar.push({ madde, fikra, bent });
  };
  for (let token of String(metin || "").split(/[,;\n]+/)) {
    token = token.trim().replace(/^m(?:adde)?\.?\s*/i, "");
    if (!token) continue;
    let m;
    if ((m = token.match(/^(\d+)\s*[-–]\s*(\d+)$/))) {
      const a = Number(m[1]), b = Number(m[2]);
      if (a <= b && b - a <= 150) { for (let i = a; i <= b; i++) ekle(String(i)); continue; }
      hatalar.push(token); continue;
    }
    m = token.match(/^((?:geçici|gecici|ek)\s*)?(\d+)(?:\s*\/\s*(\d+))?(?:\s*[-\/]\s*\(?([a-zçğıöşüA-ZÇĞİÖŞÜ]{1,3})\)?)?$/i);
    if (!m) { hatalar.push(token); continue; }
    const onek = m[1] ? (m[1].trim().toLocaleLowerCase("tr").startsWith("ek") ? "Ek " : "Geçici ") : "";
    ekle(onek + m[2], m[3] || "", (m[4] || "").toLocaleLowerCase("tr"));
  }
  return { parcalar, hatalar };
}

// Belirli tarihte yürürlükteki sürüm; yoksa en son sürüm
export function surumSec(surumler, tarih) {
  const sirali = [...surumler].sort((a, b) => (a.sira || 0) - (b.sira || 0));
  if (tarih) {
    const uygun = sirali.find((s) => s.baslangic <= tarih && (!s.bitis || s.bitis >= tarih));
    if (uygun) return uygun;
    if (sirali.length && tarih < sirali[0].baslangic) return sirali[0];
  }
  return sirali[sirali.length - 1] || null;
}

export async function mevzuatlariYukle(zorla = false) {
  if (state.mevzuatlar && !zorla) return state.mevzuatlar;
  const snap = await getDocs(collection(db, "mevzuat"));
  state.mevzuatlar = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.ad || "").localeCompare(b.ad || "", "tr") || (yayimBilgisi(b).tarih).localeCompare(yayimBilgisi(a).tarih));
  return state.mevzuatlar;
}

// Tüm mevzuat / hüküm / sürüm kayıtları (hacim küçük; istemcide birleştirilir)
export async function veriYukle() {
  const [mevzuatlar, hSnap, sSnap] = await Promise.all([
    mevzuatlariYukle(true),
    getDocs(collection(db, "hukumler")),
    getDocs(collection(db, "surumler"))
  ]);
  const veri = { mevzuatlar, mevzuatMap: {}, hukumler: {}, surumler: {} };
  mevzuatlar.forEach((m) => (veri.mevzuatMap[m.id] = m));
  hSnap.docs.forEach((d) => (veri.hukumler[d.id] = { id: d.id, ...d.data() }));
  sSnap.docs.forEach((d) => (veri.surumler[d.id] = { id: d.id, ...d.data() }));
  return veri;
}
export const hukumunSurumleri = (veri, hukumId) => Object.values(veri.surumler).filter((s) => s.hukumId === hukumId).sort((a, b) => (a.sira || 0) - (b.sira || 0));
export const mevzuatinHukumleri = (veri, mevzuatId) => Object.values(veri.hukumler).filter((h) => h.mevzuatId === mevzuatId).sort(hukumSirala);

export function hedefEtiketi(h, veri, kisa = false) {
  const m = veri.mevzuatMap[h.mevzuatId] || (h.hukumId && veri.mevzuatMap[veri.hukumler[h.hukumId]?.mevzuatId]);
  if (h.tur === "tumu") return kisa ? "mevzuatın tümü" : `${m ? m.ad : "(silinmiş mevzuat)"} — mevzuatın tümü`;
  const hk = veri.hukumler[h.hukumId], s = veri.surumler[h.surumId];
  if (!hk) return h.etiket || "(silinmiş hüküm)";
  const madde = `${hukumEtiketi(hk)}${hk.baslik ? " " + hk.baslik : ""}`;
  const surum = s ? ` (${s.sira}. sürüm, ${tarihGoster(s.baslangic)}–${s.bitis ? tarihGoster(s.bitis) : "…"})` : "";
  return kisa ? madde + surum : `${m ? m.ad : "(silinmiş mevzuat)"} — ${madde}${surum}`;
}

export const hukumEksikMi = (h, sonSurum) => !h.baslik || !h.hukumTuru || !(sonSurum && sonSurum.metin);

// Madde parçalarını mevcut hükümlerle eşleştir; olmayanları boş kayıt olarak oluştur
export async function hukumleriBulVeyaOlustur(mevzuat, parcalar, veri) {
  const mevcutlar = mevzuatinHukumleri(veri, mevzuat.id);
  const sonuc = [];
  const batch = writeBatch(db);
  let yeniSayisi = 0;
  const baslangic = mevzuatYururluk(mevzuat);
  for (const p of parcalar) {
    const es = mevcutlar.find((h) => maddeNormal(h.madde) === maddeNormal(p.madde) && String(h.fikra || "") === String(p.fikra || "") && String(h.bent || "").toLocaleLowerCase("tr") === String(p.bent || ""));
    if (es) { sonuc.push({ hukum: es, yeni: false }); continue; }
    const hRef = doc(collection(db, "hukumler"));
    const sRef = doc(collection(db, "surumler"));
    const hukum = { id: hRef.id, mevzuatId: mevzuat.id, madde: p.madde, fikra: p.fikra || "", bent: p.bent || "", baslik: "", hukumTuru: "", ilga: false, ilgaTarihi: null, ilgaRg: "" };
    const surum = { id: sRef.id, hukumId: hRef.id, mevzuatId: mevzuat.id, sira: 1, metin: "", baslangic, bitis: null, degistirenRg: "", not: "" };
    const { id: _h, ...hukumVeri } = hukum;
    const { id: _s, ...surumVeri } = surum;
    batch.set(hRef, { ...hukumVeri, ...olusturmaIzi() });
    batch.set(sRef, { ...surumVeri, ...olusturmaIzi() });
    veri.hukumler[hRef.id] = hukum;
    veri.surumler[sRef.id] = surum;
    mevcutlar.push(hukum);
    sonuc.push({ hukum, yeni: true });
    yeniSayisi++;
  }
  if (yeniSayisi) {
    await batch.commit();
    gunlukYaz("toplu-ekleme", "hukumler", mevzuat.id, `${mevzuat.ad}: ${yeniSayisi} yeni hüküm`);
  }
  return sonuc;
}

// Dava / karar istatistikleri: mevzuat ve hüküm bazında
export function istatistikHesapla(davalar, kararlar) {
  const sd = sonDurumHesapla(kararlar);
  const bosSayim = () => ({ lehe: 0, aleyhe: 0, kismen: 0, diger: 0, yok: 0 });
  const perMevzuat = {};
  for (const d of davalar) {
    for (const h of d.hedefler || []) {
      const pm = (perMevzuat[h.mevzuatId] ||= { davaIds: new Set(), derdest: new Set(), tumuDava: new Set(), sayim: bosSayim(), hukum: {} });
      pm.davaIds.add(d.id);
      if (!kesinlesmisMi(d)) pm.derdest.add(d.id);
      const durum = sd[`${d.id}|${hedefAnahtari(h)}`];
      const sinif = durum ? (sonucSinifi(durum.sonuc) || "diger") : "yok";
      pm.sayim[sinif]++;
      if (h.tur === "tumu") pm.tumuDava.add(d.id);
      else {
        const ph = (pm.hukum[h.hukumId] ||= { davaIds: new Set(), sayim: bosSayim() });
        ph.davaIds.add(d.id);
        ph.sayim[sinif]++;
      }
    }
  }
  return { perMevzuat, sonDurum: sd };
}

export const sayimRozetleri = (s) => (!s || (s.lehe + s.aleyhe + s.kismen + s.diger + s.yok) === 0)
  ? `<span class="soluk">—</span>`
  : `<span class="rozet yesil" title="Lehe">${s.lehe}</span> <span class="rozet kirmizi" title="Aleyhe">${s.aleyhe}</span> <span class="rozet sari" title="Kısmen">${s.kismen}</span>${s.diger ? ` <span class="rozet gri" title="Diğer sonuç">${s.diger}</span>` : ""}${s.yok ? ` <span class="rozet" title="Henüz karar yok">${s.yok} bekliyor</span>` : ""}`;

const durumRozet = (d) => (d === "kalkti"
  ? `<span class="rozet gri">Yürürlükten kalktı</span>`
  : `<span class="rozet yesil">Yürürlükte</span>`);

// ====================================================================
// MEVZUAT FORMU (dava ekranından da çağrılır)
// ====================================================================
export async function mevzuatFormu(m = {}) {
  const y = yayimBilgisi(m);
  const digerleri = (state.mevzuatlar || []).filter((x) => x.id !== m.id).map((x) => [x.id, mevzuatAdi(x)]);
  const v = await formAc({
    baslik: m.id ? "Mevzuatı düzenle" : "Yeni mevzuat",
    alanlar: [
      { ad: "ad", etiket: "Mevzuatın adı (ana metin)", zorunlu: true, deger: m.ad, genis: true, ipucu: "Değişiklik düzenlemeleri ayrı mevzuat olarak girilmez; etkilediği maddelerde sürüm olarak izlenir." },
      { ad: "tur", etiket: "Tür", tip: "select", secenekler: state.listeler.mevzuatTurleri, deger: m.tur || "Yönetmelik" },
      { ad: "durum", etiket: "Durum", tip: "select", secenekler: [["yururlukte", "Yürürlükte"], ["kalkti", "Yürürlükten kalktı"]], deger: m.durum || "yururlukte" },
      { ad: "yayimTuru", etiket: "Yayım / onay", tip: "select", secenekler: YAYIM_TURLERI, deger: m.id ? y.tur : "RG" },
      { ad: "yayimTarihi", etiket: "Yayım / onay tarihi", tip: "date", zorunlu: true, deger: y.tarih },
      { ad: "yayimSayisi", etiket: "Sayı", zorunlu: true, deger: y.sayi, yer: "RG sayısı veya olur sayısı" },
      { ad: "yururlukTarihi", etiket: "Yürürlük tarihi", tip: "date", deger: m.yururlukTarihi, ipucu: "Boş bırakılırsa yayım tarihi alınır." },
      { ad: "oncekiMevzuatId", etiket: "Yürürlükten kaldırdığı mevzuat", tip: "select", bos: "— yok —", secenekler: digerleri, deger: m.oncekiMevzuatId, genis: true, ipucu: "Aynı adlı eski düzenlemenin yerine geldiyse seçin." },
      { ad: "not", etiket: "Not", tip: "textarea", satir: 2, deger: m.not, genis: true }
    ],
    dogrula: (v) => {
      const ayni = (state.mevzuatlar || []).find((x) => x.id !== m.id && x.ad.trim().toLocaleLowerCase("tr") === v.ad.toLocaleLowerCase("tr") && yayimBilgisi(x).tarih === v.yayimTarihi && String(yayimBilgisi(x).sayi) === v.yayimSayisi);
      return ayni ? "Aynı ad ve yayım bilgisiyle kayıtlı bir mevzuat zaten var." : "";
    }
  });
  if (!v) return null;
  if (!v.yururlukTarihi) v.yururlukTarihi = v.yayimTarihi;
  return v;
}

export async function mevzuatOlustur(v) {
  const ref = await addDoc(collection(db, "mevzuat"), { ...v, ...olusturmaIzi() });
  gunlukYaz("ekleme", "mevzuat", ref.id, v.ad);
  state.mevzuatlar = null;
  return ref.id;
}

async function hukumFormu(h = {}, m) {
  const alanlar = [
    { ad: "madde", etiket: "Madde", zorunlu: true, deger: h.madde, yer: "örn. 7, Ek 1, Geçici 2" },
    { ad: "fikra", etiket: "Fıkra", deger: h.fikra, yer: "örn. 2" },
    { ad: "bent", etiket: "Bent", deger: h.bent, yer: "örn. a" },
    { ad: "hukumTuru", etiket: "Hüküm türü", tip: "select", bos: "— sonra —", secenekler: state.listeler.hukumTurleri, deger: h.hukumTuru },
    { ad: "baslik", etiket: "Başlık / konu", deger: h.baslik, genis: true, ipucu: "Hükmün ne düzenlediğini birkaç kelimeyle; boş bırakılabilir, sonra tamamlanır." }
  ];
  if (!h.id) {
    alanlar.push(
      { ad: "metin", etiket: "Hüküm metni (ilk sürüm)", tip: "textarea", satir: 6, genis: true, ipucu: "Boş bırakılabilir; 'tamamlanacaklar' listesinde görünür." },
      { ad: "baslangic", etiket: "Metnin yürürlük başlangıcı", tip: "date", zorunlu: true, deger: mevzuatYururluk(m || {}) }
    );
  }
  return formAc({ baslik: h.id ? "Hükmü düzenle" : `Yeni hüküm — ${m?.ad || ""}`, alanlar });
}

// Başlık + tür + (son sürümün) metni tek pencerede
export async function hukumTamamlaFormu(h, sonSurum) {
  const v = await formAc({
    baslik: `Tamamla — ${hukumEtiketi(h)}`,
    alanlar: [
      { ad: "hukumTuru", etiket: "Hüküm türü", tip: "select", bos: "— seçin —", secenekler: state.listeler.hukumTurleri, deger: h.hukumTuru },
      { ad: "baslik", etiket: "Başlık / konu", deger: h.baslik },
      { ad: "metin", etiket: `Hüküm metni${sonSurum ? ` (${sonSurum.sira}. sürüm, ${tarihGoster(sonSurum.baslangic)}–${sonSurum.bitis ? tarihGoster(sonSurum.bitis) : "…"})` : ""}`, tip: "textarea", satir: 8, genis: true, deger: sonSurum?.metin || "" }
    ]
  });
  if (!v) return false;
  const batch = writeBatch(db);
  batch.update(doc(db, "hukumler", h.id), { hukumTuru: v.hukumTuru, baslik: v.baslik, ...guncellemeIzi() });
  if (sonSurum) batch.update(doc(db, "surumler", sonSurum.id), { metin: v.metin, ...guncellemeIzi() });
  await batch.commit();
  gunlukYaz("tamamlama", "hukumler", h.id, hukumEtiketi(h));
  return true;
}

// ====================================================================
// MEVZUAT LİSTESİ (dava sayıları ve sonuç dağılımıyla)
// ====================================================================
export async function mevzuatSayfasi(id) {
  if (id) return mevzuatDetay(id);
  const icerik = $("#icerik");
  icerik.innerHTML = `<section class="sayfa"><p class="bilgi">Yükleniyor…</p></section>`;

  const [veri, dSnap, kSnap] = await Promise.all([veriYukle(), getDocs(collection(db, "davalar")), getDocs(collection(db, "kararlar"))]);
  const davalar = dSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const kararlar = kSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const { perMevzuat } = istatistikHesapla(davalar, kararlar);

  const eksikSayisi = (mId) => mevzuatinHukumleri(veri, mId).filter((h) => hukumEksikMi(h, hukumunSurumleri(veri, h.id).slice(-1)[0])).length;

  const liste = veri.mevzuatlar.map((m) => ({ m, st: perMevzuat[m.id], eksik: eksikSayisi(m.id), hukumSayisi: mevzuatinHukumleri(veri, m.id).length }))
    .sort((a, b) => ((b.st?.davaIds.size || 0) - (a.st?.davaIds.size || 0)) || a.m.ad.localeCompare(b.m.ad, "tr"));

  icerik.innerHTML = `
    <section class="sayfa">
      <div class="baslik-satiri">
        <h2>Mevzuat <small>(${liste.length})</small></h2>
        <div class="araclar">
          <input type="search" id="ara" placeholder="Ad veya sayı ara…">
          ${yazabilir() ? `<button class="ikincil" id="yeniMevzuat">+ Yeni mevzuat</button>` : ""}
        </div>
      </div>
      <p class="bilgi">En çok dava konusu olandan başlayarak sıralı. Dava girişi Davalar sekmesinden yapılır; mevzuat ve maddeler orada kendiliğinden oluşur.</p>
      <p id="sayfaMesaj" class="hata"></p>
      <div class="tablo-kap">
        <table>
          <thead><tr><th>Mevzuat</th><th>Tür</th><th>Yayım</th><th>Dava</th><th>Hüküm sonuçları</th><th>Hükümler</th><th>Durum</th></tr></thead>
          <tbody id="mevzuatTbody"></tbody>
        </table>
      </div>
    </section>`;

  const ciz = () => {
    const q = ($("#ara")?.value || "").toLocaleLowerCase("tr");
    const f = liste.filter(({ m }) => !q || (m.ad || "").toLocaleLowerCase("tr").includes(q) || String(yayimBilgisi(m).sayi).includes(q));
    $("#mevzuatTbody").innerHTML = f.length ? f.map(({ m, st, eksik, hukumSayisi }) => `
      <tr>
        <td><a href="#/mevzuat/${m.id}">${esc(m.ad)}</a></td>
        <td>${esc(m.tur)}</td>
        <td class="sabit">${esc(yayimKisa(m))}</td>
        <td class="sabit">${st ? `<strong>${st.davaIds.size}</strong>${st.derdest.size ? ` <span class="soluk">(${st.derdest.size} derdest)</span>` : ""}` : `<span class="soluk">0</span>`}</td>
        <td>${sayimRozetleri(st?.sayim)}</td>
        <td class="sabit">${hukumSayisi}${eksik ? ` <span class="rozet sari" title="Başlık, tür veya metni eksik">${eksik} eksik</span>` : ""}</td>
        <td>${durumRozet(m.durum)}</td>
      </tr>`).join("") : `<tr><td colspan="7" class="bilgi">${q ? "Eşleşen kayıt yok." : "Henüz mevzuat yok. İlk dava girildiğinde burada görünür."}</td></tr>`;
  };
  ciz();
  $("#ara").oninput = ciz;

  if (yazabilir()) $("#yeniMevzuat").onclick = async () => {
    const v = await mevzuatFormu();
    if (!v) return;
    try { location.hash = "#/mevzuat/" + (await mevzuatOlustur(v)); }
    catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
  };
}

// ====================================================================
// MEVZUAT DETAYI: hükümler + açılan davalar
// ====================================================================
async function mevzuatDetay(id) {
  const icerik = $("#icerik");
  icerik.innerHTML = `<section class="sayfa"><p class="bilgi">Yükleniyor…</p></section>`;

  const [veri, dSnap, kSnap] = await Promise.all([veriYukle(), getDocs(collection(db, "davalar")), getDocs(collection(db, "kararlar"))]);
  const m = veri.mevzuatMap[id];
  if (!m) { icerik.innerHTML = `<section class="sayfa"><p class="hata">Mevzuat bulunamadı.</p><a href="#/mevzuat">← Mevzuat listesi</a></section>`; return; }
  const davalar = dSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const kararlar = kSnap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(kararSirala);
  const { perMevzuat } = istatistikHesapla(davalar, kararlar);
  const st = perMevzuat[id];
  const sonKarar = {};
  for (const k of kararlar) sonKarar[k.davaId] = k;

  const hukumler = mevzuatinHukumleri(veri, id);
  const sonSurum = (hid) => hukumunSurumleri(veri, hid).slice(-1)[0];
  const onceki = m.oncekiMevzuatId ? veri.mevzuatMap[m.oncekiMevzuatId] : null;
  const sonrakiler = veri.mevzuatlar.filter((x) => x.oncekiMevzuatId === id);
  const buDavalar = davalar.filter((d) => (d.hedefler || []).some((h) => h.mevzuatId === id))
    .sort((a, b) => (b.acilisTarihi || "").localeCompare(a.acilisTarihi || ""));
  const eksikler = hukumler.filter((h) => hukumEksikMi(h, sonSurum(h.id)));

  const hukumDurum = (h) => {
    if (m.durum === "kalkti") return `<span class="rozet gri">Mevzuat yürürlükten kalktı</span>`;
    if (h.ilga) return `<span class="rozet kirmizi">İlga (${tarihGoster(h.ilgaTarihi)})</span>`;
    return `<span class="rozet yesil">Yürürlükte</span>`;
  };

  icerik.innerHTML = `
    <section class="sayfa">
      <a class="geri" href="#/mevzuat">← Mevzuat listesi</a>
      <div class="baslik-satiri">
        <h2>${esc(m.ad)}</h2>
        <div class="araclar">
          ${yazabilir() ? `<button class="ikincil" id="duzenle">Düzenle</button>` : ""}
          ${yoneticiMi() ? `<button class="ikincil tehlike" id="sil">Sil</button>` : ""}
        </div>
      </div>
      <div class="ozet">
        <div><span>Tür</span>${esc(m.tur)}</div>
        <div><span>Yayım / onay</span>${esc(yayimKisa(m))}</div>
        <div><span>Yürürlük</span>${tarihGoster(mevzuatYururluk(m))}</div>
        <div><span>Durum</span>${durumRozet(m.durum)}</div>
        <div><span>Dava</span>${st ? `<strong>${st.davaIds.size}</strong> dava${st.derdest.size ? `, ${st.derdest.size} derdest` : ""}${st.tumuDava.size ? `; ${st.tumuDava.size} davada mevzuatın tümü hedef` : ""}` : "0"}</div>
        <div><span>Hüküm sonuçları</span>${sayimRozetleri(st?.sayim)}</div>
        ${onceki ? `<div class="genis"><span>Yerine geldiği düzenleme</span><a href="#/mevzuat/${onceki.id}">${esc(mevzuatAdi(onceki))}</a></div>` : ""}
        ${sonrakiler.length ? `<div class="genis"><span>Yerine gelen düzenleme</span>${sonrakiler.map((x) => `<a href="#/mevzuat/${x.id}">${esc(mevzuatAdi(x))}</a>`).join(", ")}</div>` : ""}
        ${m.not ? `<div class="genis"><span>Not</span>${esc(m.not)}</div>` : ""}
      </div>
      <p id="sayfaMesaj" class="hata"></p>

      <div class="baslik-satiri alt">
        <h3>Hükümler <small>(${hukumler.length})</small>${eksikler.length ? ` <span class="rozet sari">${eksikler.length} hükmün başlık/tür/metni eksik</span>` : ""}</h3>
        <div class="araclar">${yazabilir() ? `<button class="ikincil" id="yeniHukum">+ Hüküm ekle</button>` : ""}</div>
      </div>
      <div class="tablo-kap">
        <table>
          <thead><tr><th>Madde</th><th>Başlık / konu</th><th>Hüküm türü</th><th>Güncel sürüm</th><th>Dava</th><th>Sonuçlar</th><th>Durum</th>${yazabilir() ? "<th></th>" : ""}</tr></thead>
          <tbody>
            ${hukumler.length ? hukumler.map((h) => {
              const ss = sonSurum(h.id), ph = st?.hukum[h.id], eksik = hukumEksikMi(h, ss);
              return `<tr>
                <td class="sabit"><a href="#/hukum/${h.id}">${esc(hukumEtiketi(h))}</a></td>
                <td>${h.baslik ? esc(h.baslik) : `<span class="soluk">—</span>`}</td>
                <td>${h.hukumTuru ? esc(h.hukumTuru) : `<span class="soluk">—</span>`}</td>
                <td class="sabit">${esc(surumEtiketi(ss))}${ss && !ss.metin ? ` <span class="rozet sari" title="Metin girilmemiş">metin yok</span>` : ""}</td>
                <td class="sabit">${ph ? `<strong>${ph.davaIds.size}</strong>` : `<span class="soluk">0</span>`}</td>
                <td>${sayimRozetleri(ph?.sayim)}</td>
                <td>${hukumDurum(h)}</td>
                ${yazabilir() ? `<td class="islemler">${eksik ? `<button class="birincil kucuk" data-tamamla="${h.id}">Tamamla</button>` : ""}</td>` : ""}
              </tr>`;
            }).join("") : `<tr><td colspan="8" class="bilgi">Henüz hüküm yok. Dava girilirken maddeler burada kendiliğinden oluşur.</td></tr>`}
          </tbody>
        </table>
      </div>

      <div class="baslik-satiri alt"><h3>Bu mevzuata açılan davalar <small>(${buDavalar.length})</small></h3></div>
      <div class="tablo-kap">
        <table>
          <thead><tr><th>Esas no · Merci</th><th>Davacı</th><th>Hedef</th><th>Son aşama</th><th>Durum</th></tr></thead>
          <tbody>
            ${buDavalar.length ? buDavalar.map((d) => {
              const sk = sonKarar[d.id];
              const hedefler = (d.hedefler || []).filter((h) => h.mevzuatId === id).map((h) => esc(hedefEtiketi(h, veri, true))).join("<br>");
              return `<tr>
                <td class="sabit"><a href="#/davalar/${d.id}"><strong>E. ${esc(d.esasNo)}</strong></a><br><span class="soluk">${esc(d.merci)}</span>${d.acilisTarihi ? `<br><span class="soluk">${tarihGoster(d.acilisTarihi)}</span>` : ""}</td>
                <td>${esc(d.davaci)}</td>
                <td>${hedefler}</td>
                <td>${sk ? `${asamaRozet(sk.asamaTuru)}<br>${sonucRozet(sk.sonuc)}` : `<span class="soluk">karar yok</span>`}</td>
                <td>${esc(d.durum || "—")}</td>
              </tr>`;
            }).join("") : `<tr><td colspan="5" class="bilgi">Bu mevzuata bağlı dava yok.</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>`;

  if (yazabilir()) {
    $("#duzenle").onclick = async () => {
      const v = await mevzuatFormu(m);
      if (!v) return;
      try {
        await updateDoc(doc(db, "mevzuat", id), { ...v, ...guncellemeIzi() });
        gunlukYaz("guncelleme", "mevzuat", id, v.ad);
        state.mevzuatlar = null;
        mevzuatDetay(id);
      } catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
    };
    $("#yeniHukum").onclick = async () => {
      const v = await hukumFormu({}, m);
      if (!v) return;
      try {
        const batch = writeBatch(db);
        const hRef = doc(collection(db, "hukumler"));
        const sRef = doc(collection(db, "surumler"));
        batch.set(hRef, { mevzuatId: id, madde: v.madde, fikra: v.fikra, bent: v.bent, baslik: v.baslik, hukumTuru: v.hukumTuru, ilga: false, ilgaTarihi: null, ilgaRg: "", ...olusturmaIzi() });
        batch.set(sRef, { hukumId: hRef.id, mevzuatId: id, sira: 1, metin: v.metin, baslangic: v.baslangic, bitis: null, degistirenRg: "", not: "", ...olusturmaIzi() });
        await batch.commit();
        gunlukYaz("ekleme", "hukumler", hRef.id, `${m.ad} ${hukumEtiketi(v)}`);
        mevzuatDetay(id);
      } catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
    };
    $$("[data-tamamla]").forEach((b) => b.onclick = async () => {
      const h = veri.hukumler[b.dataset.tamamla];
      try { if (await hukumTamamlaFormu(h, sonSurum(h.id))) mevzuatDetay(id); }
      catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
    });
  }
  if (yoneticiMi()) $("#sil").onclick = async () => {
    if (hukumler.length || buDavalar.length) { mesajGoster("Önce bu mevzuata bağlı hükümleri ve davaları kaldırmanız gerekir."); return; }
    if (!(await onayla(`"${m.ad}" silinsin mi?`))) return;
    try {
      await deleteDoc(doc(db, "mevzuat", id));
      gunlukYaz("silme", "mevzuat", id, m.ad);
      state.mevzuatlar = null;
      location.hash = "#/mevzuat";
    } catch (e) { mesajGoster("Silinemedi: " + e.message); }
  };
}

// ====================================================================
// HÜKÜM DETAYI + SÜRÜMLER
// ====================================================================
export async function hukumSayfasi(id) {
  const icerik = $("#icerik");
  if (!id) { location.hash = "#/mevzuat"; return; }
  icerik.innerHTML = `<section class="sayfa"><p class="bilgi">Yükleniyor…</p></section>`;

  const hs = await getDoc(doc(db, "hukumler", id));
  if (!hs.exists()) { icerik.innerHTML = `<section class="sayfa"><p class="hata">Hüküm bulunamadı.</p><a href="#/mevzuat">← Mevzuat listesi</a></section>`; return; }
  const h = { id, ...hs.data() };
  await mevzuatlariYukle(true);
  const m = state.mevzuatlar.find((x) => x.id === h.mevzuatId) || null;
  const sSnap = await getDocs(query(collection(db, "surumler"), where("hukumId", "==", id)));
  const surumler = sSnap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.sira || 0) - (b.sira || 0));
  const son = surumler[surumler.length - 1];
  const dSnap = await getDocs(collection(db, "davalar"));
  const buDavalar = dSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((d) => (d.hedefler || []).some((x) => x.hukumId === id));

  icerik.innerHTML = `
    <section class="sayfa">
      <a class="geri" href="#/mevzuat/${h.mevzuatId}">← ${esc(m ? m.ad : "Mevzuat")}</a>
      <div class="baslik-satiri">
        <h2>${esc(hukumEtiketi(h))} <small>${esc(h.baslik || "")}</small></h2>
        <div class="araclar">
          ${yazabilir() && hukumEksikMi(h, son) ? `<button class="birincil" id="tamamla">Tamamla</button>` : ""}
          ${yazabilir() ? `<button class="ikincil" id="duzenle">Düzenle</button>` : ""}
          ${yazabilir() && !h.ilga ? `<button class="ikincil" id="ilga">Yürürlükten kaldır</button>` : ""}
          ${yazabilir() && h.ilga ? `<button class="ikincil" id="ilgaGeri">İlgayı geri al</button>` : ""}
          ${yoneticiMi() ? `<button class="ikincil tehlike" id="sil">Sil</button>` : ""}
        </div>
      </div>
      <div class="ozet">
        <div><span>Mevzuat</span>${m ? `<a href="#/mevzuat/${m.id}">${esc(mevzuatAdi(m))}</a>` : "—"}</div>
        <div><span>Hüküm türü</span>${h.hukumTuru ? esc(h.hukumTuru) : `<span class="rozet sari">girilmedi</span>`}</div>
        <div><span>Durum</span>${h.ilga ? `<span class="rozet kirmizi">İlga (${tarihGoster(h.ilgaTarihi)}${h.ilgaRg ? ", " + esc(h.ilgaRg) : ""})</span>` : `<span class="rozet yesil">Yürürlükte</span>`}</div>
        <div><span>Dava</span>${buDavalar.length ? buDavalar.map((d) => `<a href="#/davalar/${d.id}">E. ${esc(d.esasNo)}</a>`).join(", ") : "—"}</div>
      </div>
      <p id="sayfaMesaj" class="hata"></p>
      <div class="baslik-satiri alt">
        <h3>Sürümler</h3>
        <div class="araclar">${yazabilir() ? `<button class="birincil" id="yeniSurum">+ Yeni sürüm (değişiklik)</button>` : ""}</div>
      </div>
      <div class="surumler">
        ${[...surumler].reverse().map((s) => `
          <article class="surum${s.bitis || h.ilga ? " eski" : ""}">
            <header>
              <strong>${s.sira}. sürüm</strong>
              <span>${tarihGoster(s.baslangic)} – ${s.bitis ? tarihGoster(s.bitis) : "yürürlükte"}</span>
              <span class="soluk">${s.sira === 1 && !s.degistirenRg ? "Asıl metin" : "Değiştiren: " + esc(s.degistirenRg)}</span>
              ${yazabilir() ? `<button class="ikincil kucuk" data-surum="${s.id}">Düzenle</button>` : ""}
            </header>
            ${s.metin ? `<pre class="metin">${esc(s.metin)}</pre>` : `<p class="soluk">Metin girilmemiş.</p>`}
            ${s.not ? `<p class="soluk">${esc(s.not)}</p>` : ""}
          </article>`).join("")}
        ${surumler.length ? "" : `<p class="bilgi">Sürüm kaydı yok.</p>`}
      </div>
    </section>`;

  if (yazabilir()) {
    const tamamlaBtn = $("#tamamla");
    if (tamamlaBtn) tamamlaBtn.onclick = async () => {
      try { if (await hukumTamamlaFormu(h, son)) hukumSayfasi(id); }
      catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
    };
    $("#duzenle").onclick = async () => {
      const v = await hukumFormu(h, m);
      if (!v) return;
      try {
        await updateDoc(doc(db, "hukumler", id), { madde: v.madde, fikra: v.fikra, bent: v.bent, baslik: v.baslik, hukumTuru: v.hukumTuru, ...guncellemeIzi() });
        gunlukYaz("guncelleme", "hukumler", id, hukumEtiketi(v));
        hukumSayfasi(id);
      } catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
    };
    $("#yeniSurum").onclick = async () => {
      const v = await formAc({
        baslik: `Yeni sürüm — ${hukumEtiketi(h)}`,
        alanlar: [
          { ad: "baslangic", etiket: "Yeni metnin yürürlük başlangıcı", tip: "date", zorunlu: true },
          { ad: "degistirenRg", etiket: "Değiştiren düzenleme (RG / olur tarih-sayı)", zorunlu: true, yer: "örn. RG 14.05.2022/31835" },
          { ad: "metin", etiket: "Yeni hüküm metni", tip: "textarea", satir: 8, genis: true, deger: son?.metin || "" },
          { ad: "not", etiket: "Not", tip: "textarea", satir: 2, genis: true }
        ],
        dogrula: (v) => (son && v.baslangic <= son.baslangic ? `Başlangıç tarihi önceki sürümün başlangıcından (${tarihGoster(son.baslangic)}) sonra olmalı.` : "")
      });
      if (!v) return;
      try {
        const batch = writeBatch(db);
        if (son) batch.update(doc(db, "surumler", son.id), { bitis: gunEkle(v.baslangic, -1), ...guncellemeIzi() });
        const sRef = doc(collection(db, "surumler"));
        batch.set(sRef, { hukumId: id, mevzuatId: h.mevzuatId, sira: (son?.sira || 0) + 1, metin: v.metin, baslangic: v.baslangic, bitis: null, degistirenRg: v.degistirenRg, not: v.not, ...olusturmaIzi() });
        if (h.ilga) batch.update(doc(db, "hukumler", id), { ilga: false, ilgaTarihi: null, ilgaRg: "", ...guncellemeIzi() });
        await batch.commit();
        gunlukYaz("ekleme", "surumler", sRef.id, `${hukumEtiketi(h)} ${(son?.sira || 0) + 1}. sürüm`);
        hukumSayfasi(id);
      } catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
    };
    $$("[data-surum]").forEach((b) => b.onclick = async () => {
      const s = surumler.find((x) => x.id === b.dataset.surum);
      const v = await formAc({
        baslik: `${s.sira}. sürümü düzenle`,
        alanlar: [
          { ad: "baslangic", etiket: "Yürürlük başlangıcı", tip: "date", zorunlu: true, deger: s.baslangic },
          { ad: "bitis", etiket: "Yürürlük bitişi", tip: "date", deger: s.bitis || "", ipucu: "Hâlâ yürürlükteyse boş bırakın." },
          { ad: "degistirenRg", etiket: "Değiştiren düzenleme", deger: s.degistirenRg, genis: true },
          { ad: "metin", etiket: "Hüküm metni", tip: "textarea", satir: 8, genis: true, deger: s.metin },
          { ad: "not", etiket: "Not", tip: "textarea", satir: 2, genis: true, deger: s.not }
        ],
        dogrula: (v) => (v.bitis && v.bitis < v.baslangic ? "Bitiş tarihi başlangıçtan önce olamaz." : "")
      });
      if (!v) return;
      try {
        await updateDoc(doc(db, "surumler", s.id), { ...v, bitis: v.bitis || null, ...guncellemeIzi() });
        gunlukYaz("guncelleme", "surumler", s.id, `${hukumEtiketi(h)} ${s.sira}. sürüm`);
        hukumSayfasi(id);
      } catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
    });
    const ilgaBtn = $("#ilga");
    if (ilgaBtn) ilgaBtn.onclick = async () => {
      const v = await formAc({
        baslik: `Yürürlükten kaldır — ${hukumEtiketi(h)}`,
        alanlar: [
          { ad: "ilgaTarihi", etiket: "Yürürlükten kalktığı tarih", tip: "date", zorunlu: true },
          { ad: "ilgaRg", etiket: "Kaldıran düzenleme (RG / olur tarih-sayı)", zorunlu: true, genis: true }
        ],
        kaydetYazi: "Yürürlükten kaldır",
        dogrula: (v) => (son && v.ilgaTarihi <= son.baslangic ? "Tarih, son sürümün başlangıcından sonra olmalı." : "")
      });
      if (!v) return;
      try {
        const batch = writeBatch(db);
        batch.update(doc(db, "hukumler", id), { ilga: true, ilgaTarihi: v.ilgaTarihi, ilgaRg: v.ilgaRg, ...guncellemeIzi() });
        if (son) batch.update(doc(db, "surumler", son.id), { bitis: gunEkle(v.ilgaTarihi, -1), ...guncellemeIzi() });
        await batch.commit();
        gunlukYaz("ilga", "hukumler", id, `${hukumEtiketi(h)} ${tarihGoster(v.ilgaTarihi)}`);
        hukumSayfasi(id);
      } catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
    };
    const geriBtn = $("#ilgaGeri");
    if (geriBtn) geriBtn.onclick = async () => {
      if (!(await onayla("İlga kaydı kaldırılsın ve son sürüm yeniden yürürlükte sayılsın mı?"))) return;
      try {
        const batch = writeBatch(db);
        batch.update(doc(db, "hukumler", id), { ilga: false, ilgaTarihi: null, ilgaRg: "", ...guncellemeIzi() });
        if (son) batch.update(doc(db, "surumler", son.id), { bitis: null, ...guncellemeIzi() });
        await batch.commit();
        gunlukYaz("ilga-geri", "hukumler", id, hukumEtiketi(h));
        hukumSayfasi(id);
      } catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
    };
  }
  if (yoneticiMi()) $("#sil").onclick = async () => {
    if (buDavalar.length) { mesajGoster(`Bu hüküm ${buDavalar.length} davada hedef; önce o davalardan kaldırın.`); return; }
    if (!(await onayla(`${hukumEtiketi(h)} ve ${surumler.length} sürümü silinsin mi? Bu işlem geri alınamaz.`))) return;
    try {
      const batch = writeBatch(db);
      surumler.forEach((s) => batch.delete(doc(db, "surumler", s.id)));
      batch.delete(doc(db, "hukumler", id));
      await batch.commit();
      gunlukYaz("silme", "hukumler", id, `${m?.ad || ""} ${hukumEtiketi(h)}`);
      location.hash = "#/mevzuat/" + h.mevzuatId;
    } catch (e) { mesajGoster("Silinemedi: " + e.message); }
  };
}
