// Davalar → dava konusu hedefler (madde sürümleri / mevzuatın tümü) → aşama kararları
import {
  collection, doc, getDoc, getDocs, addDoc, updateDoc, deleteDoc, query, where, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  db, state, $, $$, esc, yazabilir, yoneticiMi, tarihGoster, gunEkle, bugunIso,
  olusturmaIzi, guncellemeIzi, gunlukYaz, mesajGoster, formAc, onayla,
  hedefAnahtari, sonucSinifi, sonucRozet, asamaRozet, asamaKodu, kararSirala, sonDurumHesapla
} from "./core.js";
import {
  veriYukle, mevzuatAdi, yayimKisa, hukumEtiketi, surumEtiketi, hedefEtiketi, maddeNormal,
  maddeListesiAyristir, hukumleriBulVeyaOlustur, surumSec, hukumunSurumleri, mevzuatinHukumleri,
  mevzuatFormu, mevzuatOlustur
} from "./mevzuat.js";

// ---------- Süre: tebliğden itiraz / temyiz son günü (İYUK 27/7: 7 gün, İYUK 46: 30 gün) ----------
function gunFarki(isoA, isoB) {
  const [y1, m1, d1] = isoA.split("-").map(Number);
  const [y2, m2, d2] = isoB.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}
export function sureBilgisi(karar, davaninKararlari) {
  if (!karar.tebligTarihi) return null;
  const kod = asamaKodu(karar.asamaTuru);
  let gun = 0, ad = "", sonrakiKod = "";
  if (kod === "yd") { gun = 7; ad = "YD itiraz"; sonrakiKod = "yditiraz"; }
  else if (kod === "esas") { gun = 30; ad = "Temyiz"; sonrakiKod = "ust"; }
  if (!gun) return null;
  if ((davaninKararlari || []).some((k) => k.id !== karar.id && asamaKodu(k.asamaTuru) === sonrakiKod && k.kararTarihi >= karar.kararTarihi)) return null;
  const son = gunEkle(karar.tebligTarihi, gun);
  return { ad, son, kalan: gunFarki(bugunIso(), son) };
}

function hedefOzeti(dava, veri) {
  const gruplar = {};
  for (const h of dava.hedefler || []) {
    const m = veri.mevzuatMap[h.mevzuatId];
    const ad = m ? m.ad : "(silinmiş mevzuat)";
    const hk = veri.hukumler[h.hukumId];
    (gruplar[ad] ||= []).push(h.tur === "tumu" ? "tümü" : hk ? hukumEtiketi(hk) : "?");
  }
  const parcalar = Object.entries(gruplar).map(([ad, hs]) => `<strong>${esc(ad)}</strong>: ${esc(hs.join(", "))}`);
  return parcalar.length ? parcalar.join("<br>") : `<span class="soluk">hedef eklenmedi</span>`;
}

async function davaninKararlariniGetir(davaId) {
  const snap = await getDocs(query(collection(db, "kararlar"), where("davaId", "==", davaId)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(kararSirala);
}

// ====================================================================
// DAVA LİSTESİ
// ====================================================================
export async function davalarSayfasi(id) {
  if (id) return davaDetay(id);
  const icerik = $("#icerik");
  icerik.innerHTML = `<section class="sayfa"><p class="bilgi">Yükleniyor…</p></section>`;

  const [veri, dSnap, kSnap] = await Promise.all([veriYukle(), getDocs(collection(db, "davalar")), getDocs(collection(db, "kararlar"))]);
  const davalar = dSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.acilisTarihi || "").localeCompare(a.acilisTarihi || "") || (b.esasNo || "").localeCompare(a.esasNo || ""));
  const kararlar = kSnap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(kararSirala);
  const sonKarar = {};
  for (const k of kararlar) sonKarar[k.davaId] = k;

  const L = state.listeler;
  const hukukcular = Array.from(new Set([...(L.hukukcular || []), ...davalar.map((d) => d.hukukcu).filter(Boolean)]));
  const sec = (idAd, bosEtiket, secenekler) => `<select id="${idAd}"><option value="">${esc(bosEtiket)}</option>${secenekler.map((s) => { const [v, l] = Array.isArray(s) ? s : [s, s]; return `<option value="${esc(v)}">${esc(l)}</option>`; }).join("")}</select>`;

  icerik.innerHTML = `
    <section class="sayfa">
      <div class="baslik-satiri">
        <h2>Davalar <small>(${davalar.length})</small></h2>
        <div class="araclar">${yazabilir() ? `<button class="birincil" id="yeniDava">+ Yeni dava</button>` : ""}</div>
      </div>
      <div class="filtreler">
        <input type="search" id="ara" placeholder="Esas no, davacı, konu, madde…">
        ${sec("fDurum", "Tüm durumlar", L.davaDurumlari)}
        ${sec("fMevzuat", "Tüm mevzuat", veri.mevzuatlar.map((m) => [m.id, mevzuatAdi(m)]))}
        ${sec("fHukukcu", "Tüm hukukçular", hukukcular)}
        ${sec("fSonuc", "Son aşama sonucu", L.sonuclar)}
      </div>
      <p id="sayfaMesaj" class="hata"></p>
      <div class="tablo-kap">
        <table>
          <thead><tr><th>Esas no · Merci</th><th>Davacı</th><th>Hukukçu</th><th>Dava konusu</th><th>Son aşama</th><th>Durum</th></tr></thead>
          <tbody id="davaTbody"></tbody>
        </table>
      </div>
    </section>`;

  const ciz = () => {
    const q = ($("#ara").value || "").toLocaleLowerCase("tr");
    const fD = $("#fDurum").value, fM = $("#fMevzuat").value, fH = $("#fHukukcu").value, fS = $("#fSonuc").value;
    const f = davalar.filter((d) => {
      if (fD && d.durum !== fD) return false;
      if (fH && d.hukukcu !== fH) return false;
      if (fM && !(d.hedefler || []).some((h) => h.mevzuatId === fM)) return false;
      if (fS && sonKarar[d.id]?.sonuc !== fS) return false;
      if (q) {
        const metin = [d.esasNo, d.merci, d.davaci, d.konu, d.davayaKonuIslem, d.not, ...(d.hedefler || []).map((h) => hedefEtiketi(h, veri))].join(" ").toLocaleLowerCase("tr");
        if (!metin.includes(q)) return false;
      }
      return true;
    });
    $("#davaTbody").innerHTML = f.length ? f.map((d) => {
      const sk = sonKarar[d.id];
      return `
      <tr>
        <td class="sabit"><a href="#/davalar/${d.id}"><strong>E. ${esc(d.esasNo)}</strong></a><br><span class="soluk">${esc(d.merci)}</span>${d.acilisTarihi ? `<br><span class="soluk">${tarihGoster(d.acilisTarihi)}</span>` : ""}</td>
        <td>${esc(d.davaci)}${d.davaciTuru ? `<br><span class="soluk">${esc(d.davaciTuru)}</span>` : ""}</td>
        <td>${esc(d.hukukcu || "—")}</td>
        <td>${hedefOzeti(d, veri)}</td>
        <td>${sk ? `${asamaRozet(sk.asamaTuru)}<br>${sonucRozet(sk.sonuc)}<br><span class="soluk">${tarihGoster(sk.kararTarihi)}</span>` : `<span class="soluk">karar yok</span>`}</td>
        <td>${esc(d.durum || "—")}</td>
      </tr>`;
    }).join("") : `<tr><td colspan="6" class="bilgi">${davalar.length ? "Filtreye uyan dava yok." : "Henüz dava girilmedi."}</td></tr>`;
  };
  ciz();
  ["#ara", "#fDurum", "#fMevzuat", "#fHukukcu", "#fSonuc"].forEach((s) => { $(s).oninput = ciz; $(s).onchange = ciz; });

  if (yazabilir()) $("#yeniDava").onclick = async () => {
    const v = await davaFormu({}, davalar);
    if (!v) return;
    try {
      const ref = await addDoc(collection(db, "davalar"), { ...v, hedefler: [], ...olusturmaIzi() });
      gunlukYaz("ekleme", "davalar", ref.id, `${v.merci} E. ${v.esasNo}`);
      location.hash = "#/davalar/" + ref.id;
    } catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
  };
}

async function davaFormu(d = {}, tumDavalar = []) {
  const L = state.listeler;
  const hukukcular = Array.from(new Set([...(L.hukukcular || []), ...(d.hukukcu ? [d.hukukcu] : [])]));
  return formAc({
    baslik: d.id ? "Davayı düzenle" : "Yeni dava",
    alanlar: [
      { ad: "merci", etiket: "Davanın görüldüğü merci", tip: "select", secenekler: L.merciler, deger: d.merci, zorunlu: true },
      { ad: "esasNo", etiket: "Esas no", zorunlu: true, deger: d.esasNo, yer: "örn. 2023/1234" },
      { ad: "acilisTarihi", etiket: "Dava açılış tarihi", tip: "date", deger: d.acilisTarihi, ipucu: "Madde eklerken o tarihte yürürlükteki metin önerilir." },
      { ad: "durum", etiket: "Dava durumu", tip: "select", secenekler: L.davaDurumlari, deger: d.durum || L.davaDurumlari[0] },
      { ad: "davaci", etiket: "Davacı", zorunlu: true, deger: d.davaci, genis: true, ipucu: "Birden fazla davacı varsa virgülle ayırın." },
      { ad: "davaciTuru", etiket: "Davacı türü", tip: "select", bos: "— seçilmedi —", secenekler: L.davaciTurleri, deger: d.davaciTuru },
      { ad: "hukukcu", etiket: "Davayı takip eden hukukçu", tip: "select", bos: "— seçilmedi —", secenekler: hukukcular, deger: d.hukukcu, ipucu: hukukcular.length ? "" : "Listeler sekmesinden hukukçu ekleyebilirsiniz." },
      { ad: "davayaKonuIslem", etiket: "Davaya konu işlem (dilekçedeki haliyle)", deger: d.davayaKonuIslem, genis: true, ipucu: "örn. RG 14.05.2022/31835 sayılı Değişiklik Yönetmeliği m.3 — hedef maddeler ana metin üzerinden ayrıca eklenir." },
      { ad: "konu", etiket: "İddianın özü", tip: "textarea", satir: 3, deger: d.konu, genis: true },
      { ad: "not", etiket: "Not", tip: "textarea", satir: 2, deger: d.not, genis: true }
    ],
    dogrula: (v) => {
      const ayni = tumDavalar.find((x) => x.id !== d.id && x.merci === v.merci && (x.esasNo || "").trim() === v.esasNo);
      return ayni ? `Bu merci ve esas numarasıyla kayıtlı bir dava zaten var (davacı: ${ayni.davaci}).` : "";
    }
  });
}

// ====================================================================
// HEDEF ÖNİZLEME PENCERESİ (madde listesi → sürüm onayı)
// ====================================================================
function onizlemeAc(dava, mevzuat, satirlar, veri) {
  // satirlar: [{ parca, hukum|null, surumler, secilen, ekli }]
  return new Promise((resolve) => {
    const dlg = $("#modal");
    const kisalt = (t) => (t ? (t.length > 140 ? t.slice(0, 140) + "…" : t) : "");
    dlg.innerHTML = `
      <div class="modal-form onizleme">
        <h3>Dava konusu maddeler — ${esc(mevzuat.ad)}</h3>
        <p class="bilgi">${dava.acilisTarihi ? `Dava açılış tarihinde (${tarihGoster(dava.acilisTarihi)}) yürürlükte olan sürüm önerildi; dava konusu metin farklıysa sürümü değiştirin.` : "Dava açılış tarihi girilmediği için en son sürüm önerildi."} Kayıtlı olmayan maddeler boş kayıt olarak oluşturulur; başlık, tür ve metin sonradan tamamlanır.</p>
        <div class="tablo-kap">
          <table>
            <thead><tr><th>Madde</th><th>Kayıt</th><th>Sürüm</th><th>Metin</th></tr></thead>
            <tbody>
              ${satirlar.map((s, i) => `
                <tr class="${s.ekli ? "pasif" : ""}">
                  <td class="sabit"><strong>${esc(hukumEtiketi(s.parca))}</strong></td>
                  <td>${s.ekli ? `<span class="rozet gri">zaten ekli</span>` : s.hukum ? `<span class="rozet yesil">kayıtlı</span>${s.hukum.baslik ? `<br><span class="soluk">${esc(s.hukum.baslik)}</span>` : ""}` : `<span class="rozet sari">yeni oluşturulacak</span>`}</td>
                  <td>${s.hukum && !s.ekli ? `<select data-satir="${i}">${s.surumler.map((v) => `<option value="${v.id}"${v.id === s.secilen?.id ? " selected" : ""}>${esc(surumEtiketi(v))}</option>`).join("")}</select>` : s.ekli ? "" : `<span class="soluk">1. sürüm (yeni)</span>`}</td>
                  <td class="metin-ozet" data-metin="${i}">${s.hukum && !s.ekli ? (s.secilen?.metin ? esc(kisalt(s.secilen.metin)) : `<span class="rozet sari">metin yok</span>`) : ""}</td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>
        <p class="hata" id="modalHata"></p>
        <div class="modal-dugmeler">
          <button type="button" class="ikincil" id="onizIptal">Vazgeç</button>
          <button type="button" class="birincil" id="onizEkle">Ekle (${satirlar.filter((s) => !s.ekli).length})</button>
        </div>
      </div>`;
    const kapat = (sonuc) => { dlg.close(); dlg.innerHTML = ""; resolve(sonuc); };
    $$("select[data-satir]", dlg).forEach((sel) => sel.onchange = () => {
      const s = satirlar[Number(sel.dataset.satir)];
      s.secilen = s.surumler.find((v) => v.id === sel.value);
      $(`[data-metin="${sel.dataset.satir}"]`, dlg).innerHTML = s.secilen?.metin ? esc(kisalt(s.secilen.metin)) : `<span class="rozet sari">metin yok</span>`;
    });
    $("#onizIptal", dlg).onclick = () => kapat(null);
    $("#onizEkle", dlg).onclick = () => kapat(satirlar.filter((s) => !s.ekli));
    dlg.oncancel = (e) => { e.preventDefault(); kapat(null); };
    dlg.showModal();
  });
}

// ====================================================================
// DAVA DETAYI
// ====================================================================
async function davaDetay(id) {
  const icerik = $("#icerik");
  icerik.innerHTML = `<section class="sayfa"><p class="bilgi">Yükleniyor…</p></section>`;

  const [veri, ds, kararlar] = await Promise.all([veriYukle(), getDoc(doc(db, "davalar", id)), davaninKararlariniGetir(id)]);
  if (!ds.exists()) { icerik.innerHTML = `<section class="sayfa"><p class="hata">Dava bulunamadı.</p><a href="#/davalar">← Davalar</a></section>`; return; }
  const dava = { id, ...ds.data(), hedefler: ds.data().hedefler || [] };
  const L = state.listeler;
  const sonDurum = sonDurumHesapla(kararlar);

  const kararKarti = (k) => {
    const sure = sureBilgisi(k, kararlar);
    return `
      <article class="karar ${sonucSinifi(k.sonuc)}" id="karar-${k.id}">
        <header>
          ${asamaRozet(k.asamaTuru)}
          <strong>${esc(k.merci || "")}</strong>
          ${k.dosyaNo ? `<span class="soluk">${esc(k.dosyaNo)}</span>` : ""}
          <span>Karar: ${tarihGoster(k.kararTarihi) || "—"}</span>
          <span>Tebliğ: ${k.tebligTarihi ? tarihGoster(k.tebligTarihi) : "—"}</span>
          ${sonucRozet(k.sonuc)}
          ${sure ? `<span class="sure-uyari ${sure.kalan < 0 ? "gecti" : sure.kalan <= 3 ? "yakin" : ""}">${esc(sure.ad)} son günü ${tarihGoster(sure.son)} (${sure.kalan < 0 ? Math.abs(sure.kalan) + " gün geçti" : sure.kalan === 0 ? "bugün" : sure.kalan + " gün kaldı"})</span>` : ""}
          ${yazabilir() ? `<div class="araclar"><button class="ikincil kucuk" data-karar-duzenle="${k.id}">Düzenle</button>${yoneticiMi() ? `<button class="ikincil kucuk tehlike" data-karar-sil="${k.id}">Sil</button>` : ""}</div>` : ""}
        </header>
        <div class="satirlar">
          ${(k.hukumSonuclari || []).length ? `<div class="genis"><span>Hüküm bazında sonuç</span><ul>${k.hukumSonuclari.map((hs) => `<li>${esc(hedefEtiketi(hs, veri, true))} → ${sonucRozet(hs.sonuc)}</li>`).join("")}</ul></div>` : ""}
          ${(k.gerekceTipleri || []).length ? `<div class="genis"><span>Gerekçe tipi</span>${k.gerekceTipleri.map((g) => `<span class="rozet">${esc(g)}</span>`).join(" ")}</div>` : ""}
          ${k.gerekceOzeti ? `<div class="genis"><span>Gerekçe özeti</span>${esc(k.gerekceOzeti)}</div>` : ""}
          ${k.dersNotu ? `<div class="genis"><span>Ders notu</span>${esc(k.dersNotu)}</div>` : ""}
          ${asamaKodu(k.asamaTuru) === "aym" ? `<div><span>Başvuru yolu</span>${esc(k.basvuruYolu || "—")}</div><div><span>İptal hükmünün yürürlük tarihi</span>${k.iptalYururlukTarihi ? tarihGoster(k.iptalYururlukTarihi) : "—"}</div>` : ""}
        </div>
      </article>`;
  };

  icerik.innerHTML = `
    <section class="sayfa">
      <a class="geri" href="#/davalar">← Davalar</a>
      <div class="baslik-satiri">
        <h2>${esc(dava.merci)} <small>E. ${esc(dava.esasNo)}</small></h2>
        <div class="araclar">
          ${yazabilir() ? `<button class="ikincil" id="duzenle">Düzenle</button>` : ""}
          ${yoneticiMi() ? `<button class="ikincil tehlike" id="sil">Sil</button>` : ""}
        </div>
      </div>
      <div class="ozet">
        <div><span>Davacı</span>${esc(dava.davaci)}${dava.davaciTuru ? ` <span class="rozet">${esc(dava.davaciTuru)}</span>` : ""}</div>
        <div><span>Takip eden hukukçu</span>${esc(dava.hukukcu || "—")}</div>
        <div><span>Açılış tarihi</span>${dava.acilisTarihi ? tarihGoster(dava.acilisTarihi) : "—"}</div>
        <div><span>Durum</span>${esc(dava.durum || "—")}</div>
        ${dava.davayaKonuIslem ? `<div class="genis"><span>Davaya konu işlem</span>${esc(dava.davayaKonuIslem)}</div>` : ""}
        ${dava.konu ? `<div class="genis"><span>İddianın özü</span>${esc(dava.konu)}</div>` : ""}
        ${dava.not ? `<div class="genis"><span>Not</span>${esc(dava.not)}</div>` : ""}
      </div>
      <p id="sayfaMesaj" class="hata"></p>

      <div class="baslik-satiri alt"><h3>Dava konusu hükümler <small>(${dava.hedefler.length})</small></h3></div>
      ${yazabilir() ? `
      <div class="hedef-panel">
        <div class="hedef-satir">
          <label class="alan combo-kap"><span>Mevzuat (ana metin)</span>
            <input id="mAra" placeholder="Adını yazmaya başlayın…" autocomplete="off">
            <div id="mListe" class="combo-liste" hidden></div>
          </label>
          <label class="alan"><span>Hedef</span>
            <select id="hDuzey"><option value="madde">Madde(ler)</option><option value="tumu">Mevzuatın tümü</option></select>
          </label>
          <label class="alan madde-alani"><span>Madde listesi</span>
            <input id="mMaddeler" placeholder="örn. 5, 7, 9-12, 15/2, 15/3-a, Geçici 3">
          </label>
          <button class="birincil" id="hOnizle">Önizle ve ekle</button>
        </div>
        <div id="mSecili" class="soluk kucuk-yazi">Mevzuat seçilmedi. Kayıtlı değilse listenin altından anında oluşturabilirsiniz.</div>
      </div>` : ""}
      <div class="tablo-kap">
        <table>
          <thead><tr><th>Hedef</th><th>Sürüm</th><th>Son durum</th>${yazabilir() ? "<th></th>" : ""}</tr></thead>
          <tbody>
            ${dava.hedefler.length ? dava.hedefler.map((h, i) => {
              const m = veri.mevzuatMap[h.mevzuatId], hk = veri.hukumler[h.hukumId], s = veri.surumler[h.surumId];
              const sd = sonDurum[`${id}|${hedefAnahtari(h)}`];
              const hedefHtml = h.tur === "tumu"
                ? `<strong>Mevzuatın tümü</strong><br><span class="soluk">${m ? `<a href="#/mevzuat/${m.id}">${esc(m.ad)}</a>` : "(silinmiş mevzuat)"}</span>`
                : m && hk
                  ? `<a href="#/hukum/${hk.id}">${esc(hukumEtiketi(hk))}</a> ${hk.baslik ? esc(hk.baslik) : `<span class="soluk">(başlık girilmedi)</span>`}<br><span class="soluk">${esc(m.ad)}</span>${hk.hukumTuru ? ` <span class="rozet">${esc(hk.hukumTuru)}</span>` : ` <span class="rozet sari">tür girilmedi</span>`}`
                  : `<span class="hata">${esc(h.etiket || "silinmiş hüküm")}</span>`;
              return `<tr>
                <td>${hedefHtml}</td>
                <td class="sabit">${h.tur === "tumu" ? "—" : esc(surumEtiketi(s))}${s && !s.metin ? ` <span class="rozet sari" title="Metin girilmemiş">metin yok</span>` : ""}</td>
                <td>${sd ? `${sonucRozet(sd.sonuc)}<br><span class="soluk">${esc(sd.asama)} · ${tarihGoster(sd.tarih)}</span>` : `<span class="soluk">karar yok</span>`}</td>
                ${yazabilir() ? `<td class="islemler"><button class="ikincil kucuk" data-hedef-sil="${i}">Kaldır</button></td>` : ""}
              </tr>`;
            }).join("") : `<tr><td colspan="4" class="bilgi">Henüz hedef eklenmedi. Mevzuatı seçin, madde numaralarını yazın (ya da "mevzuatın tümü"nü seçin), "Önizle ve ekle" deyin.</td></tr>`}
          </tbody>
        </table>
      </div>

      <div class="baslik-satiri alt">
        <h3>Kararlar <small>(${kararlar.length})</small></h3>
        <div class="araclar">${yazabilir() ? `<button class="birincil" id="yeniKarar"${dava.hedefler.length ? "" : " disabled title='Önce dava konusu hüküm ekleyin'"}>+ Yeni karar</button>` : ""}</div>
      </div>
      ${yazabilir() && dava.hedefler.length ? `<p class="bilgi">Mahkeme listede olmayan bir maddeye hükmettiyse önce yukarıdan o maddeyi ekleyin, sonra kararı girin.</p>` : ""}
      <div class="kararlar">
        ${kararlar.length ? [...kararlar].reverse().map(kararKarti).join("") : `<p class="bilgi">Henüz karar girilmedi.</p>`}
      </div>
    </section>`;

  if (!yazabilir()) return;

  // --- Dava düzenle / sil ---
  $("#duzenle").onclick = async () => {
    const dSnap = await getDocs(collection(db, "davalar"));
    const v = await davaFormu(dava, dSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
    if (!v) return;
    try {
      await updateDoc(doc(db, "davalar", id), { ...v, ...guncellemeIzi() });
      gunlukYaz("guncelleme", "davalar", id, `${v.merci} E. ${v.esasNo}`);
      davaDetay(id);
    } catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
  };
  if (yoneticiMi()) $("#sil").onclick = async () => {
    if (!(await onayla(`E. ${dava.esasNo} davası ve ${kararlar.length} kararı silinsin mi? Bu işlem geri alınamaz.`))) return;
    try {
      const batch = writeBatch(db);
      kararlar.forEach((k) => batch.delete(doc(db, "kararlar", k.id)));
      batch.delete(doc(db, "davalar", id));
      await batch.commit();
      gunlukYaz("silme", "davalar", id, `${dava.merci} E. ${dava.esasNo}`);
      location.hash = "#/davalar";
    } catch (e) { mesajGoster("Silinemedi: " + e.message); }
  };

  // --- Mevzuat seçici (yaz → seç / anında oluştur) ---
  let seciliMevzuat = null;
  const mAra = $("#mAra"), mListe = $("#mListe"), mSecili = $("#mSecili"), hDuzey = $("#hDuzey"), mMaddeler = $("#mMaddeler");
  const mevzuatSec = (m) => {
    seciliMevzuat = m;
    mAra.value = m ? mevzuatAdi(m) : "";
    mListe.hidden = true;
    mSecili.innerHTML = m ? `Seçili: <strong>${esc(m.ad)}</strong> · ${esc(yayimKisa(m))} · ${mevzuatinHukumleri(veri, m.id).length} kayıtlı hüküm` : "Mevzuat seçilmedi.";
    if (m) (hDuzey.value === "tumu" ? $("#hOnizle") : mMaddeler).focus();
  };
  const listeyiCiz = () => {
    const q = mAra.value.trim().toLocaleLowerCase("tr");
    const eslesen = veri.mevzuatlar.filter((m) => !q || m.ad.toLocaleLowerCase("tr").includes(q) || yayimKisa(m).toLocaleLowerCase("tr").includes(q)).slice(0, 12);
    mListe.innerHTML = eslesen.map((m) => `<div class="combo-secenek" data-mid="${m.id}"><strong>${esc(m.ad)}</strong><br><span class="soluk">${esc(m.tur)} · ${esc(yayimKisa(m))}${m.durum === "kalkti" ? " · yürürlükten kalktı" : ""}</span></div>`).join("")
      + (q ? `<div class="combo-secenek yeni" data-yeni="1">➕ Yeni mevzuat ekle: "${esc(mAra.value.trim())}"</div>` : (eslesen.length ? "" : `<div class="combo-secenek soluk">Kayıtlı mevzuat yok; adını yazarak oluşturun.</div>`));
    mListe.hidden = false;
    $$(".combo-secenek[data-mid]", mListe).forEach((el) => el.onmousedown = (e) => { e.preventDefault(); mevzuatSec(veri.mevzuatMap[el.dataset.mid]); });
    const yeni = $(".combo-secenek[data-yeni]", mListe);
    if (yeni) yeni.onmousedown = async (e) => {
      e.preventDefault(); mListe.hidden = true;
      const v = await mevzuatFormu({ ad: mAra.value.trim() });
      if (!v) return;
      try {
        const yeniId = await mevzuatOlustur(v);
        const taze = await veriYukle();
        Object.assign(veri, taze);
        mevzuatSec(veri.mevzuatMap[yeniId]);
        mesajGoster("Mevzuat oluşturuldu; şimdi maddeleri yazıp ekleyin.", false);
      } catch (err) { mesajGoster("Mevzuat kaydedilemedi: " + err.message); }
    };
  };
  mAra.oninput = () => { seciliMevzuat = null; mSecili.textContent = "Mevzuat seçilmedi."; listeyiCiz(); };
  mAra.onfocus = listeyiCiz;
  mAra.onblur = () => setTimeout(() => (mListe.hidden = true), 150);
  mAra.onkeydown = (e) => { if (e.key === "Escape") mListe.hidden = true; };
  hDuzey.onchange = () => { mMaddeler.disabled = hDuzey.value === "tumu"; mMaddeler.placeholder = hDuzey.value === "tumu" ? "mevzuatın tümü seçildi" : "örn. 5, 7, 9-12, 15/2, Geçici 3"; };
  mMaddeler.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("#hOnizle").click(); } };

  // --- Hedef ekleme ---
  const hedefleriKaydet = async (yeniler, ozet) => {
    await updateDoc(doc(db, "davalar", id), { hedefler: [...dava.hedefler, ...yeniler], ...guncellemeIzi() });
    gunlukYaz("hedef-ekleme", "davalar", id, ozet);
    davaDetay(id);
  };
  $("#hOnizle").onclick = async () => {
    mesajGoster("");
    if (!seciliMevzuat) { mesajGoster("Önce mevzuatı seçin (listeden ya da yeni oluşturarak)."); mAra.focus(); return; }
    const m = seciliMevzuat;
    if (hDuzey.value === "tumu") {
      const yeni = { tur: "tumu", mevzuatId: m.id, etiket: `${m.ad} — mevzuatın tümü` };
      if (dava.hedefler.some((h) => hedefAnahtari(h) === hedefAnahtari(yeni))) { mesajGoster("Bu mevzuatın tümü zaten hedef olarak ekli."); return; }
      try { await hedefleriKaydet([yeni], yeni.etiket); } catch (e) { mesajGoster("Eklenemedi: " + e.message); }
      return;
    }
    const { parcalar, hatalar } = maddeListesiAyristir(mMaddeler.value);
    if (hatalar.length) { mesajGoster(`Anlaşılamayan ifade: ${hatalar.join(", ")} — örnek biçim: 5, 7, 9-12, 15/2, 15/3-a, Geçici 3`); return; }
    if (!parcalar.length) { mesajGoster("Madde numaralarını yazın; örn. 5, 7, 9-12, 15/2"); mMaddeler.focus(); return; }

    const mevcutlar = mevzuatinHukumleri(veri, m.id);
    const satirlar = parcalar.map((p) => {
      const hukum = mevcutlar.find((h) => maddeNormal(h.madde) === maddeNormal(p.madde) && String(h.fikra || "") === String(p.fikra || "") && String(h.bent || "").toLocaleLowerCase("tr") === String(p.bent || "")) || null;
      const surumler = hukum ? hukumunSurumleri(veri, hukum.id) : [];
      const secilen = hukum ? surumSec(surumler, dava.acilisTarihi) : null;
      const ekli = !!hukum && dava.hedefler.some((h) => h.hukumId === hukum.id);
      return { parca: p, hukum, surumler, secilen, ekli };
    });
    if (satirlar.every((s) => s.ekli)) { mesajGoster("Yazdığınız maddelerin hepsi zaten ekli."); return; }

    const secim = await onizlemeAc(dava, m, satirlar, veri);
    if (!secim) return;
    try {
      const yeniParcalar = secim.filter((s) => !s.hukum).map((s) => s.parca);
      const olusanlar = yeniParcalar.length ? await hukumleriBulVeyaOlustur(m, yeniParcalar, veri) : [];
      const yeniler = secim.map((s) => {
        let hukum = s.hukum, surumId = s.secilen?.id;
        if (!hukum) {
          hukum = olusanlar.find((o) => maddeNormal(o.hukum.madde) === maddeNormal(s.parca.madde) && String(o.hukum.fikra || "") === String(s.parca.fikra || "") && String(o.hukum.bent || "") === String(s.parca.bent || ""))?.hukum;
          surumId = hukumunSurumleri(veri, hukum.id)[0]?.id;
        }
        const h = { tur: "hukum", mevzuatId: m.id, hukumId: hukum.id, surumId };
        h.etiket = hedefEtiketi(h, veri);
        return h;
      }).filter((h) => !dava.hedefler.some((x) => hedefAnahtari(x) === hedefAnahtari(h)));
      await hedefleriKaydet(yeniler, `${m.ad}: ${yeniler.length} hedef`);
    } catch (e) { mesajGoster("Eklenemedi: " + e.message); }
  };
  $$("[data-hedef-sil]").forEach((b) => b.onclick = async () => {
    const i = Number(b.dataset.hedefSil);
    const h = dava.hedefler[i];
    const kullanan = kararlar.filter((k) => (k.hukumSonuclari || []).some((hs) => hedefAnahtari(hs) === hedefAnahtari(h)));
    const uyari = kullanan.length ? ` Bu hedefe ${kullanan.length} kararda sonuç girilmiş; o kayıtlar kararlarda kalır.` : "";
    if (!(await onayla(`"${hedefEtiketi(h, veri)}" davadan kaldırılsın mı?${uyari}`))) return;
    try {
      await updateDoc(doc(db, "davalar", id), { hedefler: dava.hedefler.filter((_, j) => j !== i), ...guncellemeIzi() });
      gunlukYaz("hedef-silme", "davalar", id, hedefEtiketi(h, veri));
      davaDetay(id);
    } catch (e) { mesajGoster("Kaldırılamadı: " + e.message); }
  });

  // --- Karar ekle / düzenle / sil ---
  const kararFormu = async (k = {}) => {
    const mevcut = {};
    for (const hs of k.hukumSonuclari || []) mevcut[hedefAnahtari(hs)] = hs.sonuc;
    const alanlar = [
      { ad: "asamaTuru", etiket: "Aşama", tip: "select", secenekler: L.asamaTurleri, deger: k.asamaTuru, zorunlu: true },
      { ad: "merci", etiket: "Kararı veren merci", tip: "select", secenekler: L.merciler, deger: k.merci || dava.merci, zorunlu: true },
      { ad: "dosyaNo", etiket: "Dosya / karar no", deger: k.dosyaNo, yer: "örn. K. 2024/567 veya YD İtiraz No 2023/89" },
      { ad: "sonuc", etiket: "Kararın genel sonucu", tip: "select", secenekler: L.sonuclar, deger: k.sonuc, zorunlu: true },
      { ad: "kararTarihi", etiket: "Karar tarihi", tip: "date", deger: k.kararTarihi, zorunlu: true },
      { ad: "tebligTarihi", etiket: "İdareye tebliğ tarihi", tip: "date", deger: k.tebligTarihi, ipucu: "İtiraz (7 gün) / temyiz (30 gün) son günü buradan hesaplanır." },
      { tip: "baslik", ad: "_b1", etiket: "Hüküm bazında sonuç", ipucu: "Boş bırakılan hükümlere kararın genel sonucu uygulanır." },
      ...dava.hedefler.map((h, i) => ({ ad: "hs_" + i, etiket: hedefEtiketi(h, veri, true), tip: "select", bos: "— genel sonuç —", secenekler: L.sonuclar, deger: mevcut[hedefAnahtari(h)] || "", genis: true })),
      { tip: "baslik", ad: "_b2", etiket: "Gerekçe ve değerlendirme" },
      { ad: "gerekceTipleri", etiket: "Gerekçe tipi (YD / iptal / bozma kararları için)", tip: "coklu", secenekler: L.gerekceTipleri, deger: k.gerekceTipleri || [], genis: true },
      { ad: "gerekceOzeti", etiket: "Mahkemenin gerekçesi (özet)", tip: "textarea", satir: 4, deger: k.gerekceOzeti, genis: true },
      { ad: "dersNotu", etiket: "Ders notu — bu karardan ne öğrendik?", tip: "textarea", satir: 3, deger: k.dersNotu, genis: true },
      { tip: "baslik", ad: "_b3", etiket: "Yalnızca AYM kararları için" },
      { ad: "basvuruYolu", etiket: "Başvuru yolu", tip: "select", bos: "—", secenekler: ["İptal davası", "İtiraz yolu (somut norm denetimi)", "Bireysel başvuru"], deger: k.basvuruYolu },
      { ad: "iptalYururlukTarihi", etiket: "İptal hükmünün yürürlük tarihi", tip: "date", deger: k.iptalYururlukTarihi, ipucu: "AYM iptalin etkisini ertelediyse o tarih." }
    ];
    const v = await formAc({
      baslik: k.id ? "Kararı düzenle" : `Yeni karar — E. ${dava.esasNo}`,
      alanlar,
      dogrula: (v) => (v.tebligTarihi && v.tebligTarihi < v.kararTarihi ? "Tebliğ tarihi karar tarihinden önce olamaz." : "")
    });
    if (!v) return null;
    const hukumSonuclari = dava.hedefler.map((h, i) => ({ tur: h.tur || "hukum", mevzuatId: h.mevzuatId, hukumId: h.hukumId || null, surumId: h.surumId || null, sonuc: v["hs_" + i] || v.sonuc }));
    return {
      davaId: id, asamaTuru: v.asamaTuru, merci: v.merci, dosyaNo: v.dosyaNo, sonuc: v.sonuc,
      kararTarihi: v.kararTarihi, tebligTarihi: v.tebligTarihi || null, hukumSonuclari,
      gerekceTipleri: v.gerekceTipleri, gerekceOzeti: v.gerekceOzeti, dersNotu: v.dersNotu,
      basvuruYolu: v.basvuruYolu || "", iptalYururlukTarihi: v.iptalYururlukTarihi || null
    };
  };

  const yeniKararBtn = $("#yeniKarar");
  if (yeniKararBtn) yeniKararBtn.onclick = async () => {
    const v = await kararFormu();
    if (!v) return;
    try {
      const ref = await addDoc(collection(db, "kararlar"), { ...v, ...olusturmaIzi() });
      gunlukYaz("ekleme", "kararlar", ref.id, `E. ${dava.esasNo} ${v.asamaTuru}: ${v.sonuc}`);
      davaDetay(id);
    } catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
  };
  $$("[data-karar-duzenle]").forEach((b) => b.onclick = async () => {
    const k = kararlar.find((x) => x.id === b.dataset.kararDuzenle);
    const v = await kararFormu(k);
    if (!v) return;
    try {
      await updateDoc(doc(db, "kararlar", k.id), { ...v, ...guncellemeIzi() });
      gunlukYaz("guncelleme", "kararlar", k.id, `E. ${dava.esasNo} ${v.asamaTuru}: ${v.sonuc}`);
      davaDetay(id);
    } catch (e) { mesajGoster("Kaydedilemedi: " + e.message); }
  });
  $$("[data-karar-sil]").forEach((b) => b.onclick = async () => {
    const k = kararlar.find((x) => x.id === b.dataset.kararSil);
    if (!(await onayla(`${k.asamaTuru} (${tarihGoster(k.kararTarihi)}) kararı silinsin mi?`))) return;
    try {
      await deleteDoc(doc(db, "kararlar", k.id));
      gunlukYaz("silme", "kararlar", k.id, `E. ${dava.esasNo} ${k.asamaTuru}`);
      davaDetay(id);
    } catch (e) { mesajGoster("Silinemedi: " + e.message); }
  });
}
