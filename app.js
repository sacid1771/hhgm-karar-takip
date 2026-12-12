// HHGM Karar Takip — giriş, yetki ve sayfa yönlendirme
import {
  GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc, updateDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { auth, db, state, $, $$, esc, rolAdi } from "./core.js";
import { listeleriYukle, ayarlarSayfasi } from "./ayarlar.js";
import { kullanicilarSayfasi } from "./kullanicilar.js";
import { mevzuatSayfasi, hukumSayfasi } from "./mevzuat.js";

// ---------- Rotalar ----------
const yerTutucu = (baslik, metin) => async () => {
  $("#icerik").innerHTML = `<section class="sayfa"><h2>${esc(baslik)}</h2><p class="bilgi">${esc(metin)}</p></section>`;
};
const ROTALAR = {
  "":            { sayfa: yerTutucu("Davalar", "Dava listesi ve giriş ekranı bir sonraki adımda eklenecek."), menu: "davalar" },
  davalar:       { sayfa: yerTutucu("Davalar", "Dava listesi ve giriş ekranı bir sonraki adımda eklenecek."), menu: "davalar" },
  mevzuat:       { sayfa: mevzuatSayfasi, menu: "mevzuat" },
  hukum:         { sayfa: hukumSayfasi, menu: "mevzuat" },
  gostergeler:   { sayfa: yerTutucu("Göstergeler", "Veri girişleri başladıktan sonra eklenecek."), menu: "gostergeler" },
  kullanicilar:  { sayfa: kullanicilarSayfasi, menu: "kullanicilar", rol: "yonetici" },
  ayarlar:       { sayfa: ayarlarSayfasi, menu: "ayarlar", rol: "yonetici" }
};

let yonlendirmeSayaci = 0;
async function yonlendir() {
  if (!state.user) return;
  const [ad, id] = location.hash.replace(/^#\/?/, "").split("/");
  const rota = ROTALAR[ad] || ROTALAR[""];
  if (rota.rol && state.user.rol !== rota.rol) { location.hash = "#/davalar"; return; }
  $$("#menu a").forEach((a) => a.classList.toggle("aktif", a.dataset.menu === rota.menu));
  window.scrollTo(0, 0);
  const sayac = ++yonlendirmeSayaci;
  try {
    await rota.sayfa(id);
  } catch (e) {
    if (sayac === yonlendirmeSayaci) {
      $("#icerik").innerHTML = `<section class="sayfa"><p class="hata">Sayfa yüklenemedi: ${esc(e.message)}</p></section>`;
    }
  }
}
window.addEventListener("hashchange", yonlendir);

// ---------- Giriş / çıkış ----------
$("#googleGiris").addEventListener("click", async () => {
  $("#girisMesaj").textContent = "";
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (e) {
    if (e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request") {
      $("#girisMesaj").textContent = "Giriş yapılamadı: " + e.message;
    }
  }
});
$("#cikis").addEventListener("click", () => signOut(auth));

let bekleyenMesaj = "";
async function reddet(mesaj) {
  bekleyenMesaj = mesaj;
  await signOut(auth);
  girisEkrani(mesaj);
}

onAuthStateChanged(auth, async (user) => {
  if (!user) { girisEkrani(bekleyenMesaj); bekleyenMesaj = ""; return; }

  const eposta = (user.email || "").toLowerCase();
  const ref = doc(db, "kullanicilar", eposta);
  let snap;
  try {
    snap = await getDoc(ref);
  } catch (e) {
    await reddet(e.code === "permission-denied"
      ? "Bu Google hesabı sisteme tanımlı değil. Yöneticinize başvurun."
      : "Yetki kontrolü yapılamadı: " + e.message);
    return;
  }
  if (!snap.exists() || snap.data().aktif !== true) {
    await reddet("Bu Google hesabı sisteme tanımlı değil veya pasif durumda. Yöneticinize başvurun.");
    return;
  }

  const k = snap.data();
  state.user = { eposta, ad: k.ad || user.displayName || eposta, rol: k.rol || "goruntuleyen" };
  updateDoc(ref, { sonGiris: serverTimestamp() }).catch(() => {});
  try { await listeleriYukle(); } catch (_) { /* varsayılan listelerle devam */ }
  uygulamaEkrani();
});

function girisEkrani(mesaj = "") {
  state.user = null;
  state.mevzuatlar = null;
  $("#ust").hidden = true;
  $("#icerik").hidden = true;
  $("#icerik").innerHTML = "";
  $("#girisEkrani").hidden = false;
  $("#girisMesaj").textContent = mesaj;
}

function uygulamaEkrani() {
  $("#girisEkrani").hidden = true;
  $("#ust").hidden = false;
  $("#icerik").hidden = false;
  $("#kullaniciAd").textContent = state.user.ad;
  $("#kullaniciRol").textContent = rolAdi(state.user.rol);
  $$("[data-rol]").forEach((el) => (el.hidden = el.dataset.rol !== state.user.rol));
  if (!location.hash) location.hash = "#/davalar";
  else yonlendir();
}
