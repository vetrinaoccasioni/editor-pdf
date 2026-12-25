// Blocco dell'editor PDF per chi non è registrato con email verificata.
// Regola ferrea di Gianluca: l'Editor PDF è GRATUITO, ma si usa solo
// dopo la registrazione gratuita con email verificata (link di Firebase
// oppure codice OTP via email: il segno OTP sta su Firestore «utenti»/<uid>).
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const area = document.getElementById("area-editor");
const blocco = document.getElementById("blocco-registrazione");
const bloccoExtra = document.getElementById("blocco-extra");

// L'editor è abilitato SOLO se: utente loggato E email verificata
// (verifica via link Firebase oppure verifica OTP registrata dal server).
async function utenteAbilitato(user, db) {
  if (!user) return false;
  if (user.emailVerified) return true;
  if (db) {
    try {
      const snap = await getDoc(doc(db, "utenti", user.uid));
      if (snap.exists() && snap.data().otpVerificato === true) return true;
    } catch (e) { /* Firestore non raggiungibile: resta solo la verifica via link */ }
  }
  return false;
}

function mostraBlocco(extra) {
  if (area) area.style.display = "none";
  if (blocco) blocco.style.display = "block";
  if (bloccoExtra) {
    bloccoExtra.textContent = extra || "";
    bloccoExtra.style.display = extra ? "block" : "none";
  }
  window.EDITOR_ABILITATO = false;
}

function mostraEditor() {
  if (blocco) blocco.style.display = "none";
  if (area) area.style.display = "block";
  window.EDITOR_ABILITATO = true;
}

const cfg = window.FIREBASE_CONFIG || {};
if (!cfg.apiKey || cfg.apiKey === "DA_INSERIRE") {
  mostraBlocco("La registrazione è in fase di attivazione: riprova più tardi, oppure contattaci via email.");
} else {
  const app = getApps().length ? getApp() : initializeApp(cfg);
  const auth = getAuth(app);
  const db = getFirestore(app);
  // Finché Firebase non risponde, l'editor resta nascosto e bloccato.
  mostraBlocco("");
  onAuthStateChanged(auth, async (user) => {
    if (await utenteAbilitato(user, db)) {
      mostraEditor();
    } else if (user) {
      mostraBlocco("Hai già un account, ma la tua email non è ancora verificata: apri «Il mio account» e completa la verifica (link via email o codice OTP) per iniziare a modificare i tuoi PDF.");
    } else {
      mostraBlocco("");
    }
  });
}
