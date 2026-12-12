// Mevzuat → Hüküm → Sürüm tanımları
import {
  collection, doc, getDoc, getDocs, addDoc, updateDoc, deleteDoc, query, where, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  db, state, $, $$, esc, yazabilir, yoneticiMi, tarihGoster, gunEkle,
  olusturmaIzi, guncellemeIzi, gunlukYaz, mesajGoster, formAc, onayla
} from "./core.js";

// ---------- Ortak yardımcılar (dava ekranları da kullanacak) ----------
export const mevzuatAdi = (m) => (m ? `${m.ad} (RG ${tarihGoster(m.rgTarih)}/${m.rgSayi})` : "");
export function hukumEtiketi(h) {
  let s = "m. " + (h.madde || "?");
  if (h.fikra) s += "/" + h.fikra;
  if (h.bent) s += "-(" + h.bent + ")";
  return s;
}
export const surumEtiketi = (s) => (s ? `${s.sira}. sürüm · ${tarihGoster(s.baslangic)} – ${s.bitis ? tarihGoster(s.bitis) : "…"}` : "—");

export async function mevzuatlariYukle(zorla = false) {
  if (state.mevzuatlar && !zorla) return state.mevzuatlar;
  const snap = await getDocs(collection(db, "mevzuat"));
  state.mevzuatlar = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.ad || "").localeCompare(b.ad || "", "tr") || (b.rgTarih || "").localeCompare(a.rgTarih || ""));
  return state.mevzuatlar;
}

export async function hukumleriGetir(mevzuatId) {
  const snap = await getDocs(query(collection(db, "hukumler"), where("mevzuatId", "==", mevzuatId)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(hukumSirala);
}

export async function surumleriGetir(hukumId) {
  const snap = await getDocs(query(collection(db, "surumler"), where("hukumId", "==", hukumId)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.sira || 0) - (b.sira || 0));
}

function maddeAnahtar(madde) {
  const m = String(madde || "").trim().toLocaleLowerCase("tr");
  let grup = 0;
  if (m.startsWith("ek")) grup = 1;
  else if (m.startsWith("geçici") || m.startsWith("gecici")) grup = 2;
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

const durumRozet = (d) => (d === "kalkti"
  ? `<span class="rozet gri">Yürürlükten kalktı</span>`
  : `<span class="rozet yesil">Yürürlükte</span>`);

// ====================================================================
// MEVZUAT LİSTESİ
// ====================================================================
export async function mevzuatSayfasi(id) {
  if (id) return mevzuatDetay(id);
  const icerik = $("#icerik");
  icerik.innerHTML = `
    <section class="sayfa">
      <div class="baslik-satiri">
        <h2>Mevzuat</h2>
        <div class="araclar">
          <input type="search" id="ara" placeholder="Ad veya RG sayısı ara…">
          ${yazabilir() ? `<button class="birincil" id="yeniMevzuat">+ Yeni mevzuat</button>` : ""}
        </div>
      </div>
      <p id="sayfaMesaj" class="hata"></p>
      <div class="tablo-kap">
        <table>
          <thead><tr><th>Mevzuat</th><th>Tür</th><th>RG tarih / sayı</th><th>Yürürlük</th><th>Durum</th></tr></thead>
          <tbody id="mevzuatTbody"><tr><td colspan="5">Yükleniyor…</td></tr></tbody>
        </table>
      </div>
    </section>`;

  const liste = await mevzuatlariYukle(true);
  const ciz = () => {
    const q = ($("#ara")?.value || "").toLocaleLowerCase("tr");
    const f = liste.filter((m) => !q || (m.ad || "").toLocaleLowerCase("tr").includes(q) || String(m.rgSayi || "").includes(q));
    const tbody = $("#mevzuatTbody");
    if (!tbody) return;
    tbody.innerHTML = f.length ? f.map((m) => `
      <tr>
        <td><a href="#/mevzuat/${m.id}">${esc(m.ad)}</a></td>
        <td>${esc(m.tur)}</td>
        <td>${tarihGoster(m.rgTarih)} / ${esc(m.rgSayi)}</td>
        <td>${tarihGoster(m.yururlukTarihi || m.rgTarih)}</td>
        <td>${durumRozet(m.durum)}</td>
      </tr>`).join("") : `<tr><td colspan="5" class="bilgi">${q ? "Eşleşen kayıt yok." : "Henüz mevzuat girilmedi."}</td></tr>`;
  };
  ciz();
  $("#ara").oninput = ciz;

  if (yazabilir()) $("#yeniMevzuat").onclick = async () => {
    const v = await mevzuatFormu();
    if (!v) return;
    try {
      const ref = await addDoc(collection(db, "mevzuat"), { ...v, ...olusturmaIzi() });
      gunlukYaz("ekleme", "mevzuat", ref.id, v.ad);
      state.mevzuatlar = null;
      location.hash = "#/mevzuat/" + ref.id;
    } catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
  };
}

async function mevzuatFormu(m = {}) {
  const digerleri = (state.mevzuatlar || []).filter((x) => x.id !== m.id).map((x) => [x.id, mevzuatAdi(x)]);
  const v = await formAc({
    baslik: m.id ? "Mevzuatı düzenle" : "Yeni mevzuat",
    alanlar: [
      { ad: "ad", etiket: "Mevzuatın adı", zorunlu: true, deger: m.ad, genis: true },
      { ad: "tur", etiket: "Tür", tip: "select", secenekler: state.listeler.mevzuatTurleri, deger: m.tur || "Yönetmelik" },
      { ad: "durum", etiket: "Durum", tip: "select", secenekler: [["yururlukte", "Yürürlükte"], ["kalkti", "Yürürlükten kalktı"]], deger: m.durum || "yururlukte" },
      { ad: "rgTarih", etiket: "RG tarihi", tip: "date", zorunlu: true, deger: m.rgTarih },
      { ad: "rgSayi", etiket: "RG sayısı", zorunlu: true, deger: m.rgSayi, yer: "örn. 31834" },
      { ad: "yururlukTarihi", etiket: "Yürürlük tarihi", tip: "date", deger: m.yururlukTarihi, ipucu: "Boş bırakılırsa RG tarihi alınır." },
      { ad: "oncekiMevzuatId", etiket: "Yürürlükten kaldırdığı mevzuat", tip: "select", bos: "— yok —", secenekler: digerleri, deger: m.oncekiMevzuatId, genis: true, ipucu: "Aynı adlı eski düzenlemenin yerine geldiyse seçin; soy ağacı buradan kurulur." },
      { ad: "not", etiket: "Not", tip: "textarea", satir: 3, deger: m.not, genis: true }
    ]
  });
  if (!v) return null;
  if (!v.yururlukTarihi) v.yururlukTarihi = v.rgTarih;
  return v;
}

// ====================================================================
// MEVZUAT DETAYI + HÜKÜM LİSTESİ
// ====================================================================
async function mevzuatDetay(id) {
  const icerik = $("#icerik");
  icerik.innerHTML = `<section class="sayfa"><p class="bilgi">Yükleniyor…</p></section>`;
  await mevzuatlariYukle();
  let m = state.mevzuatlar.find((x) => x.id === id);
  if (!m) {
    const s = await getDoc(doc(db, "mevzuat", id));
    if (!s.exists()) { icerik.innerHTML = `<section class="sayfa"><p class="hata">Mevzuat bulunamadı.</p><a href="#/mevzuat">← Mevzuat listesi</a></section>`; return; }
    m = { id, ...s.data() };
  }
  const [hukumler, surumSnap] = await Promise.all([
    hukumleriGetir(id),
    getDocs(query(collection(db, "surumler"), where("mevzuatId", "==", id)))
  ]);
  const surumler = surumSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const guncelSurum = (hid) => surumler.filter((x) => x.hukumId === hid).sort((a, b) => (b.sira || 0) - (a.sira || 0))[0];
  const onceki = m.oncekiMevzuatId ? state.mevzuatlar.find((x) => x.id === m.oncekiMevzuatId) : null;
  const sonrakiler = state.mevzuatlar.filter((x) => x.oncekiMevzuatId === id);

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
        <div><span>RG tarih / sayı</span>${tarihGoster(m.rgTarih)} / ${esc(m.rgSayi)}</div>
        <div><span>Yürürlük</span>${tarihGoster(m.yururlukTarihi || m.rgTarih)}</div>
        <div><span>Durum</span>${durumRozet(m.durum)}</div>
        ${onceki ? `<div class="genis"><span>Yerine geldiği düzenleme</span><a href="#/mevzuat/${onceki.id}">${esc(mevzuatAdi(onceki))}</a></div>` : ""}
        ${sonrakiler.length ? `<div class="genis"><span>Yerine gelen düzenleme</span>${sonrakiler.map((x) => `<a href="#/mevzuat/${x.id}">${esc(mevzuatAdi(x))}</a>`).join(", ")}</div>` : ""}
        ${m.not ? `<div class="genis"><span>Not</span>${esc(m.not)}</div>` : ""}
      </div>
      <p id="sayfaMesaj" class="hata"></p>
      <div class="baslik-satiri alt">
        <h3>Hükümler <small>(${hukumler.length})</small></h3>
        <div class="araclar">${yazabilir() ? `<button class="birincil" id="yeniHukum">+ Yeni hüküm</button>` : ""}</div>
      </div>
      <div class="tablo-kap">
        <table>
          <thead><tr><th>Madde</th><th>Başlık / konu</th><th>Hüküm türü</th><th>Güncel sürüm</th><th>Durum</th></tr></thead>
          <tbody>
            ${hukumler.length ? hukumler.map((h) => `
              <tr>
                <td class="sabit"><a href="#/hukum/${h.id}">${esc(hukumEtiketi(h))}</a></td>
                <td>${esc(h.baslik)}</td>
                <td>${esc(h.hukumTuru)}</td>
                <td>${esc(surumEtiketi(guncelSurum(h.id)))}</td>
                <td>${hukumDurum(h)}</td>
              </tr>`).join("") : `<tr><td colspan="5" class="bilgi">Henüz hüküm girilmedi. Dava konusu olan maddeleri "+ Yeni hüküm" ile ekleyin.</td></tr>`}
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
        batch.set(hRef, {
          mevzuatId: id, madde: v.madde, fikra: v.fikra, bent: v.bent, baslik: v.baslik,
          hukumTuru: v.hukumTuru, ilga: false, ilgaTarihi: null, ilgaRg: "", ...olusturmaIzi()
        });
        batch.set(sRef, {
          hukumId: hRef.id, mevzuatId: id, sira: 1, metin: v.metin, baslangic: v.baslangic,
          bitis: null, degistirenRg: "", not: "", ...olusturmaIzi()
        });
        await batch.commit();
        gunlukYaz("ekleme", "hukumler", hRef.id, `${m.ad} ${hukumEtiketi(v)}`);
        location.hash = "#/hukum/" + hRef.id;
      } catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
    };
  }

  if (yoneticiMi()) $("#sil").onclick = async () => {
    if (hukumler.length) { mesajGoster("Önce bu mevzuata bağlı hükümleri silmeniz gerekir."); return; }
    if (!(await onayla(`"${m.ad}" silinsin mi?`))) return;
    try {
      await deleteDoc(doc(db, "mevzuat", id));
      gunlukYaz("silme", "mevzuat", id, m.ad);
      state.mevzuatlar = null;
      location.hash = "#/mevzuat";
    } catch (e) { mesajGoster("Silinemedi: " + e.message); }
  };
}

async function hukumFormu(h = {}, m) {
  const alanlar = [
    { ad: "madde", etiket: "Madde", zorunlu: true, deger: h.madde, yer: "örn. 7, Ek 1, Geçici 2" },
    { ad: "fikra", etiket: "Fıkra", deger: h.fikra, yer: "örn. 2" },
    { ad: "bent", etiket: "Bent", deger: h.bent, yer: "örn. a" },
    { ad: "hukumTuru", etiket: "Hüküm türü", tip: "select", secenekler: state.listeler.hukumTurleri, deger: h.hukumTuru },
    { ad: "baslik", etiket: "Başlık / konu", zorunlu: true, deger: h.baslik, genis: true, ipucu: "Hükmün ne düzenlediğini birkaç kelimeyle yazın; listelerde bu görünür." }
  ];
  if (!h.id) {
    alanlar.push(
      { ad: "metin", etiket: "Hüküm metni (ilk sürüm)", tip: "textarea", satir: 8, zorunlu: true, genis: true },
      { ad: "baslangic", etiket: "Metnin yürürlük başlangıcı", tip: "date", zorunlu: true, deger: m?.yururlukTarihi || m?.rgTarih, ipucu: "Hüküm sonradan eklendiyse ekleyen değişikliğin yürürlük tarihi." }
    );
  }
  return formAc({ baslik: h.id ? "Hükmü düzenle" : `Yeni hüküm — ${m?.ad || ""}`, alanlar });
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
  await mevzuatlariYukle();
  const m = state.mevzuatlar.find((x) => x.id === h.mevzuatId) || null;
  const surumler = await surumleriGetir(id);
  const son = surumler[surumler.length - 1];

  icerik.innerHTML = `
    <section class="sayfa">
      <a class="geri" href="#/mevzuat/${h.mevzuatId}">← ${esc(m ? m.ad : "Mevzuat")}</a>
      <div class="baslik-satiri">
        <h2>${esc(hukumEtiketi(h))} <small>${esc(h.baslik)}</small></h2>
        <div class="araclar">
          ${yazabilir() ? `<button class="ikincil" id="duzenle">Düzenle</button>` : ""}
          ${yazabilir() && !h.ilga ? `<button class="ikincil" id="ilga">Yürürlükten kaldır</button>` : ""}
          ${yazabilir() && h.ilga ? `<button class="ikincil" id="ilgaGeri">İlgayı geri al</button>` : ""}
          ${yoneticiMi() ? `<button class="ikincil tehlike" id="sil">Sil</button>` : ""}
        </div>
      </div>
      <div class="ozet">
        <div><span>Mevzuat</span>${m ? `<a href="#/mevzuat/${m.id}">${esc(mevzuatAdi(m))}</a>` : "—"}</div>
        <div><span>Hüküm türü</span>${esc(h.hukumTuru || "—")}</div>
        <div><span>Durum</span>${h.ilga ? `<span class="rozet kirmizi">İlga (${tarihGoster(h.ilgaTarihi)}${h.ilgaRg ? ", RG " + esc(h.ilgaRg) : ""})</span>` : `<span class="rozet yesil">Yürürlükte</span>`}</div>
        <div><span>Sürüm sayısı</span>${surumler.length}</div>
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
              <span class="soluk">${s.sira === 1 && !s.degistirenRg ? "Asıl metin" : "Değiştiren: RG " + esc(s.degistirenRg)}</span>
              ${yazabilir() ? `<button class="ikincil kucuk" data-surum="${s.id}">Düzenle</button>` : ""}
            </header>
            <pre class="metin">${esc(s.metin)}</pre>
            ${s.not ? `<p class="soluk">${esc(s.not)}</p>` : ""}
          </article>`).join("")}
        ${surumler.length ? "" : `<p class="bilgi">Sürüm kaydı yok.</p>`}
      </div>
    </section>`;

  if (yazabilir()) {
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
          { ad: "degistirenRg", etiket: "Değiştiren düzenlemenin RG tarih / sayısı", zorunlu: true, yer: "örn. 14.05.2022 / 31835" },
          { ad: "metin", etiket: "Yeni hüküm metni", tip: "textarea", satir: 8, zorunlu: true, genis: true, deger: son?.metin || "" },
          { ad: "not", etiket: "Not", tip: "textarea", satir: 2, genis: true }
        ],
        dogrula: (v) => (son && v.baslangic <= son.baslangic ? `Başlangıç tarihi önceki sürümün başlangıcından (${tarihGoster(son.baslangic)}) sonra olmalı.` : "")
      });
      if (!v) return;
      try {
        const batch = writeBatch(db);
        if (son) batch.update(doc(db, "surumler", son.id), { bitis: gunEkle(v.baslangic, -1), ...guncellemeIzi() });
        const sRef = doc(collection(db, "surumler"));
        batch.set(sRef, {
          hukumId: id, mevzuatId: h.mevzuatId, sira: (son?.sira || 0) + 1, metin: v.metin,
          baslangic: v.baslangic, bitis: null, degistirenRg: v.degistirenRg, not: v.not, ...olusturmaIzi()
        });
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
          { ad: "degistirenRg", etiket: "Değiştiren düzenlemenin RG tarih / sayısı", deger: s.degistirenRg, genis: true },
          { ad: "metin", etiket: "Hüküm metni", tip: "textarea", satir: 8, zorunlu: true, genis: true, deger: s.metin },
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
          { ad: "ilgaRg", etiket: "Kaldıran düzenlemenin RG tarih / sayısı", zorunlu: true, genis: true }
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
