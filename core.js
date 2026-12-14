// HHGM Karar Takip — çekirdek: Firebase bağlantısı, ortak durum, yardımcılar, form penceresi
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, collection, addDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
auth.languageCode = "tr";

export const state = {
  user: null,        // { eposta, ad, rol }
  listeler: null,    // seçim listeleri (ayarlar.js doldurur)
  mevzuatlar: null   // önbellek: [{ id, ...alanlar }]
};

export const ROL_AD = { yonetici: "Yönetici", giris: "Giriş yetkili", goruntuleyen: "Görüntüleyen" };
export const rolAdi = (rol) => ROL_AD[rol] || `Görüntüleyen (${rol})`;
export const yazabilir = () => state.user?.rol === "giris" || state.user?.rol === "yonetici";
export const yoneticiMi = () => state.user?.rol === "yonetici";

export const $ = (s, kok = document) => kok.querySelector(s);
export const $$ = (s, kok = document) => Array.from(kok.querySelectorAll(s));
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- Tarih yardımcıları (ISO 'YYYY-MM-DD' metinleri) ----------
export const tarihGoster = (iso) => (iso ? iso.split("-").reverse().join(".") : "");
export function bugunIso() {
  const d = new Date();
  return isoYap(d.getFullYear(), d.getMonth() + 1, d.getDate());
}
export function isoYap(y, a, g) {
  return `${y}-${String(a).padStart(2, "0")}-${String(g).padStart(2, "0")}`;
}
export function gunEkle(iso, n) {
  const [y, a, g] = iso.split("-").map(Number);
  const d = new Date(y, a - 1, g + n);
  return isoYap(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

// ---------- Kayıt izleri ----------
export function olusturmaIzi() {
  return { olusturan: state.user.eposta, olusturma: serverTimestamp(), guncelleyen: state.user.eposta, guncellenme: serverTimestamp() };
}
export function guncellemeIzi() {
  return { guncelleyen: state.user.eposta, guncellenme: serverTimestamp() };
}
export function gunlukYaz(islem, koleksiyon, belgeId, ozet) {
  addDoc(collection(db, "gunluk"), {
    islem, koleksiyon, belgeId, ozet: ozet || "", kullanici: state.user.eposta, zaman: serverTimestamp()
  }).catch(() => {});
}

// ---------- Sayfa içi mesaj ----------
export function mesajGoster(metin, hata = true) {
  const el = $("#sayfaMesaj");
  if (!el) return;
  el.textContent = metin || "";
  el.className = hata ? "hata" : "basari";
  if (metin && !hata) setTimeout(() => { if (el.textContent === metin) el.textContent = ""; }, 4000);
}

// ---------- Form penceresi ----------
// alanlar: [{ ad, etiket, tip: text|date|number|select|textarea, secenekler: [v] | [[v, etiket]], deger, zorunlu, bos, ipucu, genis, satir }]
// dogrula(v): hata metni döndürürse pencere kapanmaz
export function formAc({ baslik, alanlar, kaydetYazi = "Kaydet", dogrula }) {
  return new Promise((resolve) => {
    const dlg = $("#modal");
    dlg.innerHTML = `
      <form class="modal-form" novalidate>
        <h3>${esc(baslik)}</h3>
        <div class="alanlar">${alanlar.map(alanHtml).join("")}</div>
        <p class="hata" id="modalHata"></p>
        <div class="modal-dugmeler">
          <button type="button" class="ikincil" id="modalIptal">Vazgeç</button>
          <button type="submit" class="birincil">${esc(kaydetYazi)}</button>
        </div>
      </form>`;
    const form = $("form", dlg);
    const kapat = (sonuc) => { dlg.close(); dlg.innerHTML = ""; resolve(sonuc); };
    $("#modalIptal", dlg).onclick = () => kapat(null);
    dlg.oncancel = (e) => { e.preventDefault(); kapat(null); };
    form.onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const v = {};
      for (const a of alanlar) {
        if (a.tip === "coklu") v[a.ad] = fd.getAll(a.ad).map((x) => x.toString());
        else v[a.ad] = (fd.get(a.ad) ?? "").toString().trim();
      }
      for (const a of alanlar) {
        const bos = a.tip === "coklu" ? v[a.ad].length === 0 : !v[a.ad];
        if (a.zorunlu && bos) { $("#modalHata", dlg).textContent = `"${a.etiket}" alanı zorunludur.`; return; }
      }
      const hata = dogrula ? dogrula(v) : "";
      if (hata) { $("#modalHata", dlg).textContent = hata; return; }
      kapat(v);
    };
    dlg.showModal();
    const ilk = $("input, select, textarea", dlg);
    if (ilk) ilk.focus();
  });
}

function alanHtml(a) {
  const id = "f_" + a.ad;
  let giris;
  if (a.tip === "select") {
    const bos = a.bos !== undefined ? `<option value="">${esc(a.bos)}</option>` : "";
    const secenekler = (a.secenekler || []).map((s) => {
      const [v, l] = Array.isArray(s) ? s : [s, s];
      return `<option value="${esc(v)}"${String(v) === String(a.deger ?? "") ? " selected" : ""}>${esc(l)}</option>`;
    }).join("");
    giris = `<select name="${a.ad}" id="${id}">${bos}${secenekler}</select>`;
  } else if (a.tip === "coklu") {
    const secili = new Set((a.deger || []).map(String));
    giris = `<div class="coklu">${(a.secenekler || []).map((s) => {
      const [v, l] = Array.isArray(s) ? s : [s, s];
      return `<label><input type="checkbox" name="${a.ad}" value="${esc(v)}"${secili.has(String(v)) ? " checked" : ""}> ${esc(l)}</label>`;
    }).join("")}</div>`;
  } else if (a.tip === "baslik") {
    return `<div class="alan genis alan-baslik"><strong>${esc(a.etiket)}</strong>${a.ipucu ? `<small>${esc(a.ipucu)}</small>` : ""}</div>`;
  } else if (a.tip === "textarea") {
    giris = `<textarea name="${a.ad}" id="${id}" rows="${a.satir || 5}">${esc(a.deger ?? "")}</textarea>`;
  } else {
    giris = `<input type="${a.tip || "text"}" name="${a.ad}" id="${id}" value="${esc(a.deger ?? "")}"${a.yer ? ` placeholder="${esc(a.yer)}"` : ""}>`;
  }
  return `<label class="alan${a.genis ? " genis" : ""}">
    <span>${esc(a.etiket)}${a.zorunlu ? " *" : ""}</span>
    ${giris}
    ${a.ipucu ? `<small>${esc(a.ipucu)}</small>` : ""}
  </label>`;
}

export function onayla(metin) {
  return new Promise((resolve) => {
    const dlg = $("#modal");
    dlg.innerHTML = `
      <div class="modal-form">
        <p>${esc(metin)}</p>
        <div class="modal-dugmeler">
          <button type="button" class="ikincil" id="onayHayir">Vazgeç</button>
          <button type="button" class="birincil" id="onayEvet">Evet</button>
        </div>
      </div>`;
    const kapat = (s) => { dlg.close(); dlg.innerHTML = ""; resolve(s); };
    $("#onayHayir", dlg).onclick = () => kapat(false);
    $("#onayEvet", dlg).onclick = () => kapat(true);
    dlg.oncancel = (e) => { e.preventDefault(); kapat(false); };
    dlg.showModal();
  });
}

// ---------- Dava / karar ortak yardımcıları ----------
export const YAYIM_TURLERI = ["RG", "Bakan Oluru", "Diğer"];

// Hedef: { tur: "hukum" | "tumu", mevzuatId, hukumId?, surumId? }
export const hedefAnahtari = (h) => (h.tur === "tumu" ? `tumu|${h.mevzuatId}` : `${h.hukumId}|${h.surumId}`);

export function sonucSinifi(s) {
  const t = (s || "").toLocaleLowerCase("tr");
  if (t.startsWith("lehe")) return "lehe";
  if (t.startsWith("aleyhe")) return "aleyhe";
  if (t.startsWith("kısmen") || t.startsWith("kismen")) return "kismen";
  return "";
}
export function sonucRozet(s) {
  if (!s) return `<span class="rozet gri">—</span>`;
  const k = sonucSinifi(s);
  const renk = k === "lehe" ? "yesil" : k === "aleyhe" ? "kirmizi" : k === "kismen" ? "sari" : "gri";
  return `<span class="rozet ${renk}">${esc(s)}</span>`;
}
export const asamaRozet = (a) => `<span class="rozet mavi">${esc(a || "—")}</span>`;

export function asamaKodu(a) {
  const t = (a || "").toLocaleLowerCase("tr");
  if (t.startsWith("yd itiraz")) return "yditiraz";
  if (t.startsWith("yd")) return "yd";
  if (t.startsWith("esas")) return "esas";
  if (t.startsWith("üst") || t.startsWith("ust") || t.includes("temyiz")) return "ust";
  if (t.startsWith("aym") || t.includes("anayasa")) return "aym";
  return "";
}

export const kararSirala = (a, b) =>
  (a.kararTarihi || "").localeCompare(b.kararTarihi || "") || ((a.olusturma?.seconds || 0) - (b.olusturma?.seconds || 0));

// Her (dava, hedef) için en son kararın sonucu: { "davaId|hedefAnahtarı": { sonuc, asama, tarih } }
export function sonDurumHesapla(kararlar) {
  const sd = {};
  for (const k of [...kararlar].sort(kararSirala)) {
    for (const hs of k.hukumSonuclari || []) {
      if (hs.sonuc) sd[`${k.davaId}|${hedefAnahtari(hs)}`] = { sonuc: hs.sonuc, asama: k.asamaTuru, tarih: k.kararTarihi };
    }
  }
  return sd;
}

export const kesinlesmisMi = (dava) => (dava.durum || "").toLocaleLowerCase("tr").startsWith("kesin");
