// HHGM Karar Takip — Adım 1: giriş, yetki, kullanıcı yönetimi
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, collection, getDocs, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const ROL_AD = { yonetici: "Yönetici", giris: "Giriş yetkili", goruntuleyen: "Görüntüleyen" };

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
auth.languageCode = "tr";

const state = { user: null, sayfa: "davalar" };
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- Giriş / çıkış ----------
$("#googleGiris").addEventListener("click", async () => {
  $("#girisMesaj").textContent = "";
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (e) {
    if (e.code !== "auth/popup-closed-by-user") {
      $("#girisMesaj").textContent = "Giriş yapılamadı: " + e.message;
    }
  }
});

$("#cikis").addEventListener("click", () => signOut(auth));

// Çıkış sonrası giriş ekranında gösterilecek mesaj (signOut dinleyiciyi tekrar tetiklediği için ayrı tutulur)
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
  uygulamaEkrani();
});

function girisEkrani(mesaj = "") {
  state.user = null;
  $("#ust").hidden = true;
  $$(".sayfa").forEach((s) => (s.hidden = true));
  $("#girisEkrani").hidden = false;
  $("#girisMesaj").textContent = mesaj;
}

function uygulamaEkrani() {
  $("#girisEkrani").hidden = true;
  $("#ust").hidden = false;
  $("#kullaniciAd").textContent = state.user.ad;
  $("#kullaniciRol").textContent = ROL_AD[state.user.rol] || state.user.rol;
  $$("[data-rol]").forEach((el) => (el.hidden = el.dataset.rol !== state.user.rol));
  sayfayaGit(state.sayfa);
}

// ---------- Sayfa geçişleri ----------
$$("#menu button").forEach((b) => b.addEventListener("click", () => sayfayaGit(b.dataset.sayfa)));

function sayfayaGit(ad) {
  const hedef = $("#sayfa-" + ad);
  if (!hedef) return;
  const gerekenRol = $(`#menu button[data-sayfa="${ad}"]`)?.dataset.rol;
  if (gerekenRol && state.user?.rol !== gerekenRol) ad = "davalar";
  state.sayfa = ad;
  $$(".sayfa").forEach((s) => (s.hidden = s.id !== "sayfa-" + ad));
  $$("#menu button").forEach((b) => b.classList.toggle("aktif", b.dataset.sayfa === ad));
  if (ad === "kullanicilar") kullanicilariYukle();
}

// ---------- Kullanıcı yönetimi (yalnızca yönetici) ----------
async function kullanicilariYukle() {
  const tbody = $("#kullaniciTablo tbody");
  tbody.innerHTML = "<tr><td colspan='6'>Yükleniyor…</td></tr>";
  let snap;
  try {
    snap = await getDocs(collection(db, "kullanicilar"));
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan='6' class='hata'>Liste alınamadı: ${esc(e.message)}</td></tr>`;
    return;
  }
  const liste = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.ad || "").localeCompare(b.ad || "", "tr"));

  tbody.innerHTML = "";
  for (const k of liste) {
    const tr = document.createElement("tr");
    tr.className = k.aktif ? "" : "pasif";
    tr.innerHTML = `
      <td>${esc(k.ad)}</td>
      <td>${esc(k.id)}</td>
      <td>${esc(ROL_AD[k.rol] || k.rol)}</td>
      <td>${k.aktif ? "Aktif" : "Pasif"}</td>
      <td>${k.sonGiris?.toDate ? k.sonGiris.toDate().toLocaleString("tr-TR") : "—"}</td>
      <td class="islemler">
        <button class="ikincil kucuk" data-duzenle="${esc(k.id)}">Düzenle</button>
        <button class="ikincil kucuk" data-durum="${esc(k.id)}" data-aktif="${k.aktif ? 1 : 0}">${k.aktif ? "Pasifleştir" : "Aktifleştir"}</button>
      </td>`;
    tbody.appendChild(tr);
  }

  tbody.querySelectorAll("[data-duzenle]").forEach((b) =>
    b.addEventListener("click", () => {
      const k = liste.find((x) => x.id === b.dataset.duzenle);
      $("#kEposta").value = k.id;
      $("#kAd").value = k.ad || "";
      $("#kRol").value = k.rol || "goruntuleyen";
      $("#kEposta").focus();
    })
  );

  tbody.querySelectorAll("[data-durum]").forEach((b) =>
    b.addEventListener("click", async () => {
      const id = b.dataset.durum;
      const yeniDurum = b.dataset.aktif !== "1";
      if (id === state.user.eposta && !yeniDurum) {
        $("#kullaniciMesaj").textContent = "Kendi hesabınızı pasifleştiremezsiniz.";
        return;
      }
      try {
        await updateDoc(doc(db, "kullanicilar", id), {
          aktif: yeniDurum, guncelleyen: state.user.eposta, guncellenme: serverTimestamp()
        });
        $("#kullaniciMesaj").textContent = "";
        kullanicilariYukle();
      } catch (e) {
        $("#kullaniciMesaj").textContent = "Güncellenemedi: " + e.message;
      }
    })
  );
}

$("#kullaniciForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const eposta = $("#kEposta").value.trim().toLowerCase();
  const ad = $("#kAd").value.trim();
  const rol = $("#kRol").value;
  if (!eposta || !ad) return;
  if (eposta === state.user.eposta && rol !== "yonetici") {
    $("#kullaniciMesaj").textContent = "Kendi yönetici rolünüzü düşüremezsiniz.";
    return;
  }
  try {
    await setDoc(doc(db, "kullanicilar", eposta), {
      ad, rol, aktif: true, guncelleyen: state.user.eposta, guncellenme: serverTimestamp()
    }, { merge: true });
    $("#kullaniciMesaj").textContent = "";
    $("#kullaniciForm").reset();
    kullanicilariYukle();
  } catch (e) {
    $("#kullaniciMesaj").textContent = "Kaydedilemedi: " + e.message;
  }
});

$("#kTemizle").addEventListener("click", () => {
  $("#kullaniciForm").reset();
  $("#kullaniciMesaj").textContent = "";
});
