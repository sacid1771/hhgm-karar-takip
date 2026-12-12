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
      for (const a of alanlar) v[a.ad] = (fd.get(a.ad) ?? "").toString().trim();
      for (const a of alanlar) {
        if (a.zorunlu && !v[a.ad]) { $("#modalHata", dlg).textContent = `"${a.etiket}" alanı zorunludur.`; return; }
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
