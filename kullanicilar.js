// Kullanıcı yönetimi (yalnızca yönetici)
import {
  doc, setDoc, updateDoc, collection, getDocs, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { db, state, $, $$, esc, rolAdi, yoneticiMi, gunlukYaz, mesajGoster } from "./core.js";

export async function kullanicilarSayfasi() {
  const icerik = $("#icerik");
  if (!yoneticiMi()) { icerik.innerHTML = `<section class="sayfa"><p class="bilgi">Bu sayfa yalnızca yöneticilere açıktır.</p></section>`; return; }

  icerik.innerHTML = `
    <section class="sayfa">
      <div class="baslik-satiri"><h2>Kullanıcılar</h2></div>
      <p class="bilgi">Sisteme yalnızca burada tanımlı ve aktif hesaplar girebilir. E-posta, kişinin Google hesabıyla birebir aynı olmalıdır. "Görüntüleyen" dışındaki eski roller de bu uygulamada yalnızca görüntüler.</p>
      <form id="kullaniciForm" class="satir-form">
        <input type="email" id="kEposta" placeholder="e-posta (Google hesabı)" required>
        <input type="text" id="kAd" placeholder="Ad Soyad" required>
        <select id="kRol">
          <option value="goruntuleyen">Görüntüleyen</option>
          <option value="giris">Giriş yetkili</option>
          <option value="yonetici">Yönetici</option>
        </select>
        <button type="submit" class="birincil">Kaydet</button>
        <button type="button" id="kTemizle" class="ikincil">Temizle</button>
      </form>
      <p id="sayfaMesaj" class="hata"></p>
      <div class="tablo-kap">
        <table id="kullaniciTablo">
          <thead><tr><th>Ad Soyad</th><th>E-posta</th><th>Rol</th><th>Durum</th><th>Son giriş</th><th></th></tr></thead>
          <tbody></tbody>
        </table>
      </div>
    </section>`;

  $("#kullaniciForm").onsubmit = async (ev) => {
    ev.preventDefault();
    const eposta = $("#kEposta").value.trim().toLowerCase();
    const ad = $("#kAd").value.trim();
    const rol = $("#kRol").value;
    if (!eposta || !ad) return;
    if (eposta === state.user.eposta && rol !== "yonetici") { mesajGoster("Kendi yönetici rolünüzü düşüremezsiniz."); return; }
    try {
      await setDoc(doc(db, "kullanicilar", eposta), {
        ad, rol, aktif: true, email: eposta, guncelleyen: state.user.eposta, guncellenme: serverTimestamp()
      }, { merge: true });
      gunlukYaz("kullanici", "kullanicilar", eposta, `${ad} → ${rol}`);
      mesajGoster("Kaydedildi.", false);
      $("#kullaniciForm").reset();
      kullanicilariYukle();
    } catch (e) {
      mesajGoster("Kaydedilemedi: " + e.message);
    }
  };
  $("#kTemizle").onclick = () => { $("#kullaniciForm").reset(); mesajGoster(""); };

  kullanicilariYukle();
}

async function kullanicilariYukle() {
  const tbody = $("#kullaniciTablo tbody");
  if (!tbody) return;
  tbody.innerHTML = "<tr><td colspan='6'>Yükleniyor…</td></tr>";
  let snap;
  try {
    snap = await getDocs(collection(db, "kullanicilar"));
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan='6' class='hata'>Liste alınamadı: ${esc(e.message)}</td></tr>`;
    return;
  }
  const liste = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.ad || "").localeCompare(b.ad || "", "tr"));

  tbody.innerHTML = liste.map((k) => `
    <tr class="${k.aktif ? "" : "pasif"}">
      <td>${esc(k.ad)}</td>
      <td>${esc(k.id)}</td>
      <td>${esc(rolAdi(k.rol))}</td>
      <td>${k.aktif ? "Aktif" : "Pasif"}</td>
      <td>${k.sonGiris?.toDate ? k.sonGiris.toDate().toLocaleString("tr-TR") : "—"}</td>
      <td class="islemler">
        <button class="ikincil kucuk" data-duzenle="${esc(k.id)}">Düzenle</button>
        <button class="ikincil kucuk" data-durum="${esc(k.id)}" data-aktif="${k.aktif ? 1 : 0}">${k.aktif ? "Pasifleştir" : "Aktifleştir"}</button>
      </td>
    </tr>`).join("");

  $$("[data-duzenle]", tbody).forEach((b) => b.onclick = () => {
    const k = liste.find((x) => x.id === b.dataset.duzenle);
    $("#kEposta").value = k.id;
    $("#kAd").value = k.ad || "";
    $("#kRol").value = ["goruntuleyen", "giris", "yonetici"].includes(k.rol) ? k.rol : "goruntuleyen";
    $("#kEposta").focus();
  });

  $$("[data-durum]", tbody).forEach((b) => b.onclick = async () => {
    const id = b.dataset.durum;
    const yeniDurum = b.dataset.aktif !== "1";
    if (id === state.user.eposta && !yeniDurum) { mesajGoster("Kendi hesabınızı pasifleştiremezsiniz."); return; }
    try {
      await updateDoc(doc(db, "kullanicilar", id), { aktif: yeniDurum, guncelleyen: state.user.eposta, guncellenme: serverTimestamp() });
      gunlukYaz("kullanici", "kullanicilar", id, yeniDurum ? "aktifleştirildi" : "pasifleştirildi");
      mesajGoster("");
      kullanicilariYukle();
    } catch (e) {
      mesajGoster("Güncellenemedi: " + e.message);
    }
  });
}
