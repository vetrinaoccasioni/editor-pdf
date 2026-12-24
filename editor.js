// Editor PDF Bisesi Gianluca — editor di PDF interamente nel browser.
// pdf.js mostra le pagine, pdf-lib modifica e salva. I file dell'utente
// non lasciano mai il dispositivo.
//
// COORDINATE — il punto critico, tenuto in un unico posto:
// gli oggetti sono memorizzati in FRAZIONI della pagina MOSTRATA
// (u = da sinistra, v = dall'alto, nella vista con la rotazione applicata).
// La funzione vistaInPdf() converte (u, v) in coordinate pdf-lib
// (origine in basso a sinistra della pagina NON ruotata, y verso l'alto),
// tenendo conto della rotazione totale della pagina. Anteprima e
// salvataggio usano le stesse frazioni: quello che vedi è quello che esce.

(function () {
  "use strict";

  var pdfjsLib = window.pdfjsLib;
  var PDFLib = window.PDFLib;
  if (pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  }

  // ---------- Riferimenti alla pagina ----------
  function $(id) { return document.getElementById(id); }
  var zonaDrop = $("zona-drop"), inputFile = $("input-file"), inputImmagine = $("input-immagine");
  var messaggi = $("messaggi"), elencoDoc = $("elenco-documenti");
  var areaLavoro = $("area-lavoro"), miniature = $("miniature");
  var contenitore = $("contenitore-pagina"), canvasBase = $("pagina-canvas"), canvasStrato = $("strato-canvas");
  var stratoOggetti = $("strato-oggetti");
  var indicatore = $("indicatore-pagina");
  var optColore = $("opt-colore"), optDimensione = $("opt-dimensione"), optDimValore = $("opt-dimensione-valore");
  var optCarattere = $("opt-carattere"), optRiempimento = $("opt-riempimento");
  var suggerimento = $("suggerimento-strumento");
  var pannelloFirma = $("pannello-firma"), canvasFirma = $("canvas-firma");
  var sezioneModuli = $("sezione-moduli"), campiModulo = $("campi-modulo");

  // ---------- Stato ----------
  var docJs = null;          // documento pdf.js (anteprime)
  var docLib = null;         // documento pdf-lib (salvataggio)
  var pagine = [];           // [{oggetti:[], tratti:[], rot:gradi totali, righe:[]}]
  var paginaCorrente = 0;
  var strumento = "seleziona";
  var oggettoSelezionato = null;
  var scalaCorrente = 1;     // pixel CSS per punto PDF, nella vista corrente
  var vistaW = 0, vistaH = 0; // dimensioni in punti della pagina mostrata (con rotazione)
  var campiValori = {};      // nome campo modulo -> funzione che legge il valore

  var SUGGERIMENTI = {
    "seleziona": "Trascina gli oggetti per spostarli; con la maniglia viola li ingrandisci. Doppio tocco su un testo per modificarlo.",
    "testo": "Tocca la pagina nel punto dove vuoi scrivere: compare una casella di testo da riempire e spostare.",
    "modifica-testo": "Tocca una riga e riscrivila: l'editor copre la riga originale e inserisce il tuo testo corretto, con un carattere standard simile all'originale.",
    "immagine": "Scegli un'immagine dal tuo dispositivo: verrà messa al centro della pagina, poi spostala e ingrandiscila.",
    "rettangolo": "Trascina sulla pagina per disegnare il rettangolo.",
    "ellisse": "Trascina sulla pagina per disegnare l'ellisse.",
    "linea": "Trascina sulla pagina da un punto all'altro per tracciare la linea.",
    "disegno": "Disegna a mano libera tenendo premuto e trascinando sulla pagina.",
    "evidenziatore": "Trascina sul testo da evidenziare: il tratto è semitrasparente.",
    "copertura": "Trascina sulla parte da coprire: verrà nascosta con un rettangolo bianco, poi puoi scriverci sopra con Testo."
  };

  function messaggio(testo, tipo) {
    var d = document.createElement("div");
    d.className = "msg " + (tipo || "info");
    d.textContent = testo;
    messaggi.appendChild(d);
    if (tipo === "ok") setTimeout(function () { d.remove(); }, 6000);
    return d;
  }

  function hexRgb(hex) {
    var h = (hex || "#000000").replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
  }

  // ============================================================
  // CONVERSIONE COORDINATE (unica fonte di verità)
  // (u, v): frazioni della vista ruotata, origine in alto a sinistra.
  // Risultato: punti PDF della pagina non ruotata, origine in basso
  // a sinistra — come li vuole pdf-lib. R = rotazione totale in
  // gradi orari (0/90/180/270) con cui la pagina è mostrata.
  // ============================================================
  function vistaInPdf(pag, u, v) {
    var W = pag.W, H = pag.H;
    var R = ((pag.rot % 360) + 360) % 360;
    if (R === 90) return { x: v * W, y: u * H };
    if (R === 180) return { x: (1 - u) * W, y: v * H };
    if (R === 270) return { x: (1 - v) * W, y: (1 - u) * H };
    return { x: u * W, y: (1 - v) * H };
  }

  // Rettangolo in frazioni di vista -> rettangolo pdf-lib (x, y del
  // vertice in basso a sinistra, larghezza e altezza in punti).
  function rettVistaInPdf(pag, u, v, w, h) {
    var a = vistaInPdf(pag, u, v);
    var b = vistaInPdf(pag, u + w, v + h);
    return {
      x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
      w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y)
    };
  }

  // Dimensioni (punti, pagina non ruotata) dalla pagina pdf-lib.
  function dimensioniPaginaLib(paginaLib) {
    var box = (paginaLib.getMediaBox && paginaLib.getMediaBox()) || paginaLib.getSize();
    return { W: box.width, H: box.height };
  }

  // ============================================================
  // CARICAMENTO PDF (apri / unisci)
  // ============================================================
  $("btn-scegli-file").addEventListener("click", function () { inputFile.click(); });
  inputFile.addEventListener("change", function () {
    if (inputFile.files.length) caricaFile(inputFile.files);
    inputFile.value = "";
  });
  ["dragover", "dragenter"].forEach(function (ev) {
    zonaDrop.addEventListener(ev, function (e) { e.preventDefault(); zonaDrop.classList.add("sopra"); });
  });
  ["dragleave", "drop"].forEach(function (ev) {
    zonaDrop.addEventListener(ev, function (e) { e.preventDefault(); zonaDrop.classList.remove("sopra"); });
  });
  zonaDrop.addEventListener("drop", function (e) {
    var f = e.dataTransfer && e.dataTransfer.files;
    if (f && f.length) caricaFile(f);
  });

  async function caricaFile(fileList) {
    if (!pdfjsLib || !PDFLib) {
      messaggio("Le librerie per i PDF non si sono caricate: controlla la connessione e ricarica la pagina.", "errore");
      return;
    }
    var files = Array.prototype.slice.call(fileList).filter(function (f) {
      return /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name);
    });
    if (!files.length) { messaggio("Nessun PDF tra i file scelti: apri un file che finisce con .pdf.", "errore"); return; }
    messaggio("Sto aprendo " + (files.length > 1 ? "i PDF e li sto unendo" : "il PDF") + "…", "info");
    try {
      var nuovoLib = await PDFLib.PDFDocument.create();
      var nomi = [];
      for (var i = 0; i < files.length; i++) {
        var buf = await files[i].arrayBuffer();
        var sorgente;
        try {
          sorgente = await PDFLib.PDFDocument.load(buf.slice(0), { ignoreEncryption: false });
        } catch (e) {
          throw new Error("«" + files[i].name + "» non si può aprire: se è protetto da password, i PDF con password non sono apribili.");
        }
        if (sorgente.isEncrypted) {
          throw new Error("«" + files[i].name + "» è protetto: i PDF con password non sono apribili.");
        }
        var copiate = await nuovoLib.copyPages(sorgente, sorgente.getPageIndices());
        copiate.forEach(function (p) { nuovoLib.addPage(p); });
        nomi.push(files[i].name);
      }
      docLib = nuovoLib;
      pagine = docLib.getPages().map(function (p) {
        var rot = 0;
        try { rot = p.getRotation().angle || 0; } catch (e) {}
        return { oggetti: [], tratti: [], rot: rot, righe: [] };
      });
      paginaCorrente = 0;
      oggettoSelezionato = null;
      await ricaricaAnteprime();
      costruisciModuli();
      elencoDoc.style.display = "block";
      elencoDoc.textContent = "Documento: " + nomi.join(" + ") + " — " + pagine.length + (pagine.length === 1 ? " pagina." : " pagine.");
      areaLavoro.style.display = "block";
      messaggio(files.length > 1 ? "PDF uniti in un unico documento: ora puoi modificarlo." : "PDF aperto: scegli una pagina e inizia a modificarla.", "ok");
    } catch (e) {
      messaggio(e.message || "Non sono riuscito ad aprire il PDF.", "errore");
    }
  }

  // Rigenera il documento pdf.js dalle pagine pdf-lib correnti
  // (serve dopo unisci / ruota / elimina / aggiungi pagina).
  async function ricaricaAnteprime() {
    var bytes = await docLib.save();
    if (docJs) { try { await docJs.destroy(); } catch (e) {} }
    docJs = await pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
    await costruisciMiniature();
    await mostraPagina(paginaCorrente);
  }

  async function costruisciMiniature() {
    miniature.innerHTML = "";
    for (var i = 0; i < docJs.numPages; i++) {
      (function (indice) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "miniatura" + (indice === paginaCorrente ? " selezionata" : "");
        var cv = document.createElement("canvas");
        btn.appendChild(cv);
        var num = document.createElement("span");
        num.className = "num-pagina";
        num.textContent = "Pagina " + (indice + 1);
        btn.appendChild(num);
        btn.addEventListener("click", function () { mostraPagina(indice); });
        miniature.appendChild(btn);
        docJs.getPage(indice + 1).then(function (paginaJs) {
          var vp1 = paginaJs.getViewport({ scale: 1 });
          var sc = 112 / vp1.width;
          var vp = paginaJs.getViewport({ scale: sc });
          cv.width = Math.floor(vp.width);
          cv.height = Math.floor(vp.height);
          paginaJs.render({ canvasContext: cv.getContext("2d"), viewport: vp });
        }).catch(function () {});
      })(i);
    }
  }

  // ============================================================
  // MOSTRA PAGINA (pdf.js) + livello testo per «Modifica testo»
  // ============================================================
  async function mostraPagina(indice) {
    if (!docJs || indice < 0 || indice >= docJs.numPages) return;
    paginaCorrente = indice;
    oggettoSelezionato = null;
    Array.prototype.forEach.call(miniature.children, function (el, i) {
      el.classList.toggle("selezionata", i === indice);
    });
    var paginaJs = await docJs.getPage(indice + 1);
    var contenitoreW = Math.min(880, (contenitore.parentElement.clientWidth || 880));
    var vp1 = paginaJs.getViewport({ scale: 1 });
    scalaCorrente = contenitoreW / vp1.width;
    var viewport = paginaJs.getViewport({ scale: scalaCorrente });
    vistaW = vp1.width; vistaH = vp1.height;
    pagine[indice].rot = ((paginaJs.rotate % 360) + 360) % 360;

    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvasBase.width = Math.floor(viewport.width * dpr);
    canvasBase.height = Math.floor(viewport.height * dpr);
    canvasBase.style.width = Math.floor(viewport.width) + "px";
    canvasBase.style.height = Math.floor(viewport.height) + "px";
    var ctx = canvasBase.getContext("2d");
    await paginaJs.render({
      canvasContext: ctx, viewport: viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null
    }).promise;

    canvasStrato.width = canvasBase.width;
    canvasStrato.height = canvasBase.height;
    canvasStrato.style.width = canvasBase.style.width;
    canvasStrato.style.height = canvasBase.style.height;

    indicatore.textContent = "Pagina " + (indice + 1) + " di " + docJs.numPages;
    await calcolaRighe(paginaJs, viewport);
    disegnaTratti();
    disegnaOggetti();
    aggiornaStrumento();
  }

  // Legge il livello testo di pdf.js e raggruppa gli elementi in
  // righe, in frazioni della vista: serve allo strumento
  // «Modifica testo» per trovare la riga toccata dall'utente.
  var canvasMisura = document.createElement("canvas").getContext("2d");
  async function calcolaRighe(paginaJs, viewport) {
    var st = pagine[paginaCorrente];
    st.righe = [];
    try {
      var tc = await paginaJs.getTextContent();
      var elementi = [];
      tc.items.forEach(function (item) {
        if (!item.str) return;
        var tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
        var altezzaPx = Math.hypot(tx[2], tx[3]);
        if (!altezzaPx) return;
        canvasMisura.font = altezzaPx + "px Helvetica, Arial, sans-serif";
        var larghezzaPx = canvasMisura.measureText(item.str).width;
        elementi.push({ testo: item.str, x: tx[4], base: tx[5], h: altezzaPx, w: larghezzaPx });
      });
      elementi.sort(function (a, b) { return (a.base - b.base) || (a.x - b.x); });
      var righe = [];
      elementi.forEach(function (el) {
        var riga = null;
        for (var i = righe.length - 1; i >= 0; i--) {
          if (Math.abs(righe[i].base - el.base) < Math.max(el.h, righe[i].h) * 0.45) { riga = righe[i]; break; }
        }
        if (!riga) { riga = { base: el.base, h: el.h, parti: [] }; righe.push(riga); }
        riga.parti.push(el);
        riga.h = Math.max(riga.h, el.h);
      });
      st.righe = righe.map(function (riga) {
        riga.parti.sort(function (a, b) { return a.x - b.x; });
        var testo = "", destra = null, sinistra = Infinity, destraMax = 0;
        riga.parti.forEach(function (p) {
          if (destra !== null && p.x - destra > riga.h * 0.28 && !/\s$/.test(testo) && !/^\s/.test(p.testo)) testo += " ";
          testo += p.testo;
          sinistra = Math.min(sinistra, p.x);
          destraMax = Math.max(destraMax, p.x + p.w);
          destra = p.x + p.w;
        });
        return {
          testo: testo,
          u: sinistra / viewport.width,
          v: (riga.base - riga.h * 0.85) / viewport.height,
          w: (destraMax - sinistra) / viewport.width,
          h: (riga.h * 1.12) / viewport.height,
          baseV: riga.base / viewport.height,
          dimPt: riga.h / scalaCorrente
        };
      });
    } catch (e) { /* pagina senza livello testo: Modifica testo non trova righe */ }
  }

  // ============================================================
  // OGGETTI SULLA PAGINA (DOM sopra il canvas)
  // ============================================================
  function pxPerPunto() { return scalaCorrente; }

  function disegnaOggetti() {
    stratoOggetti.innerHTML = "";
    if (!docJs) return;
    var st = pagine[paginaCorrente];
    st.oggetti.forEach(function (ogg) {
      var el = document.createElement("div");
      el.className = "oggetto " + ogg.tipo;
      el.dataset.id = ogg.id;
      if (ogg === oggettoSelezionato) el.classList.add("selezionato");
      if (ogg.tipo === "testo") {
        el.style.left = (ogg.x * 100) + "%";
        el.style.top = ((ogg.baseV - (0.85 * ogg.dimPt) / vistaH) * 100) + "%";
        el.style.fontSize = (ogg.dimPt * pxPerPunto()) + "px";
        el.style.color = ogg.colore;
        el.style.fontFamily = ogg.carattere === "Times" ? "'Times New Roman', serif"
          : ogg.carattere === "Courier" ? "'Courier New', monospace" : "Helvetica, Arial, sans-serif";
        el.style.lineHeight = "1";
        el.textContent = ogg.testo;
        el.contentEditable = (ogg === oggettoSelezionato) ? "true" : "false";
        el.spellcheck = false;
        el.addEventListener("input", function () { ogg.testo = el.textContent; });
        el.addEventListener("blur", function () { ogg.testo = el.textContent; });
      } else if (ogg.tipo === "immagine") {
        el.style.left = (ogg.x * 100) + "%";
        el.style.top = (ogg.y * 100) + "%";
        el.style.width = (ogg.w * 100) + "%";
        el.style.height = (ogg.h * 100) + "%";
        var img = document.createElement("img");
        img.src = ogg.src;
        img.alt = "";
        img.draggable = false;
        el.appendChild(img);
      } else if (ogg.tipo === "forma") {
        el.style.left = (ogg.x * 100) + "%";
        el.style.top = (ogg.y * 100) + "%";
        el.style.width = (ogg.w * 100) + "%";
        el.style.height = (ogg.h * 100) + "%";
        if (ogg.forma === "copertura") {
          el.style.background = "#ffffff";
        } else if (ogg.forma === "ellisse") {
          el.style.border = ogg.spessore + "px solid " + ogg.colore;
          el.style.borderRadius = "50%";
          if (ogg.riempimento) el.style.background = ogg.colore + "55";
        } else if (ogg.forma === "linea") {
          var dx = ogg.w * contenitore.clientWidth, dy = ogg.h * contenitore.clientHeight;
          var lung = Math.max(Math.hypot(dx, dy), 1);
          el.style.width = lung + "px";
          el.style.height = "0";
          el.style.borderTop = ogg.spessore + "px solid " + ogg.colore;
          el.style.transformOrigin = "0 0";
          el.style.transform = "rotate(" + Math.atan2(dy, dx) + "rad)";
        } else { // rettangolo
          el.style.border = ogg.spessore + "px solid " + ogg.colore;
          if (ogg.riempimento) el.style.background = ogg.colore + "55";
        }
      }
      var x = document.createElement("button");
      x.type = "button";
      x.className = "btn-cancella-ogg";
      x.textContent = "✕";
      x.title = "Cancella oggetto";
      x.addEventListener("pointerdown", function (e) { e.stopPropagation(); });
      x.addEventListener("click", function (e) { e.stopPropagation(); eliminaOggetto(ogg); });
      el.appendChild(x);
      var man = document.createElement("span");
      man.className = "maniglia";
      man.title = "Trascina per ingrandire";
      el.appendChild(man);
      collegaTrascinamento(el, ogg, man);
      stratoOggetti.appendChild(el);
    });
    $("btn-elimina-oggetto").disabled = !oggettoSelezionato;
  }

  function eliminaOggetto(ogg) {
    var st = pagine[paginaCorrente];
    st.oggetti = st.oggetti.filter(function (o) { return o !== ogg; });
    if (oggettoSelezionato === ogg) oggettoSelezionato = null;
    disegnaOggetti();
  }

  $("btn-elimina-oggetto").addEventListener("click", function () {
    if (oggettoSelezionato) eliminaOggetto(oggettoSelezionato);
  });
  document.addEventListener("keydown", function (e) {
    if ((e.key === "Delete" || e.key === "Backspace") && oggettoSelezionato &&
        document.activeElement && document.activeElement.contentEditable !== "true" &&
        !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
      eliminaOggetto(oggettoSelezionato);
    }
  });

  function seleziona(ogg) {
    oggettoSelezionato = ogg;
    disegnaOggetti();
    if (ogg && ogg.tipo === "testo") {
      var el = stratoOggetti.querySelector('[data-id="' + ogg.id + '"]');
      if (el) { el.focus(); }
    }
  }

  // Trascinamento (sposta) e maniglia (ridimensiona) in frazioni.
  function collegaTrascinamento(el, ogg, maniglia) {
    el.addEventListener("pointerdown", function (e) {
      if (e.target.classList.contains("btn-cancella-ogg")) return;
      if (strumento !== "seleziona" && strumento !== "modifica-testo") return;
      var giaSelezionato = oggettoSelezionato === ogg;
      if (!giaSelezionato) seleziona(ogg);
      if (ogg.tipo === "testo" && giaSelezionato) return; // lascia modificare il testo
      e.preventDefault();
      var rect = contenitore.getBoundingClientRect();
      var sx = e.clientX, sy = e.clientY;
      var ox = ogg.x, oy = ogg.tipo === "testo" ? ogg.baseV : ogg.y;
      function muovi(ev) {
        var du = (ev.clientX - sx) / rect.width, dv = (ev.clientY - sy) / rect.height;
        ogg.x = Math.min(0.99, Math.max(-0.2, ox + du));
        if (ogg.tipo === "testo") ogg.baseV = Math.min(1.05, Math.max(0, oy + dv));
        else ogg.y = Math.min(0.99, Math.max(-0.2, oy + dv));
        disegnaOggettiLeggero(el, ogg);
      }
      function fine() {
        document.removeEventListener("pointermove", muovi);
        document.removeEventListener("pointerup", fine);
        disegnaOggetti();
      }
      document.addEventListener("pointermove", muovi);
      document.addEventListener("pointerup", fine);
    });
    maniglia.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      e.stopPropagation();
      seleziona(ogg);
      var rect = contenitore.getBoundingClientRect();
      var sx = e.clientX, sy = e.clientY;
      var ow = ogg.w || 0.2, oh = ogg.h || 0.1, odim = ogg.dimPt || 18;
      function muovi(ev) {
        var du = (ev.clientX - sx) / rect.width, dv = (ev.clientY - sy) / rect.height;
        if (ogg.tipo === "testo") {
          ogg.dimPt = Math.min(96, Math.max(6, odim + (ev.clientX - sx + ev.clientY - sy) / 4));
        } else {
          ogg.w = Math.min(1, Math.max(0.02, ow + du));
          ogg.h = Math.min(1, Math.max(0.02, oh + dv));
        }
        disegnaOggettiLeggero(el, ogg);
      }
      function fine() {
        document.removeEventListener("pointermove", muovi);
        document.removeEventListener("pointerup", fine);
        disegnaOggetti();
      }
      document.addEventListener("pointermove", muovi);
      document.addEventListener("pointerup", fine);
    });
  }

  // Aggiorna solo la posizione dell'elemento trascinato (niente ricostruzione).
  function disegnaOggettiLeggero(el, ogg) {
    if (ogg.tipo === "testo") {
      el.style.left = (ogg.x * 100) + "%";
      el.style.top = ((ogg.baseV - (0.85 * ogg.dimPt) / vistaH) * 100) + "%";
      el.style.fontSize = (ogg.dimPt * pxPerPunto()) + "px";
    } else {
      el.style.left = (ogg.x * 100) + "%";
      el.style.top = (ogg.y * 100) + "%";
      if (ogg.tipo !== "forma" || ogg.forma !== "linea") {
        el.style.width = (ogg.w * 100) + "%";
        el.style.height = (ogg.h * 100) + "%";
      }
    }
  }

  // ============================================================
  // TRATTI A MANO LIBERA (disegno / evidenziatore) sul canvas
  // ============================================================
  function disegnaTratti() {
    var ctx = canvasStrato.getContext("2d");
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvasStrato.width, canvasStrato.height);
    if (!docJs) return;
    var W = canvasBase.clientWidth, H = canvasBase.clientHeight;
    pagine[paginaCorrente].tratti.forEach(function (tr) {
      if (tr.punti.length < 2) return;
      ctx.beginPath();
      tr.punti.forEach(function (p, i) {
        var x = p.u * W, y = p.v * H;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = tr.colore;
      ctx.globalAlpha = tr.opacita;
      ctx.lineWidth = tr.spessorePt * pxPerPunto();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.globalAlpha = 1;
    });
  }

  // ============================================================
  // STRUMENTI
  // ============================================================
  var bottoniStrumento = document.querySelectorAll("[data-strumento]");
  bottoniStrumento.forEach(function (b) {
    b.addEventListener("click", function () { impostaStrumento(b.dataset.strumento); });
  });
  function impostaStrumento(nome) {
    strumento = nome;
    bottoniStrumento.forEach(function (b) { b.classList.toggle("attivo", b.dataset.strumento === nome); });
    if (nome === "immagine") { inputImmagine.click(); impostaStrumento("seleziona"); return; }
    aggiornaStrumento();
  }
  function aggiornaStrumento() {
    var disegnoAttivo = ["testo", "modifica-testo", "rettangolo", "ellisse", "linea", "copertura", "disegno", "evidenziatore"].indexOf(strumento) >= 0;
    canvasStrato.style.pointerEvents = disegnoAttivo ? "auto" : "none";
    canvasStrato.style.cursor = strumento === "testo" || strumento === "modifica-testo" ? "text" : disegnoAttivo ? "crosshair" : "default";
    if (SUGGERIMENTI[strumento]) {
      suggerimento.textContent = SUGGERIMENTI[strumento];
      suggerimento.style.display = "block";
    } else {
      suggerimento.style.display = "none";
    }
  }
  optDimensione.addEventListener("input", function () { optDimValore.textContent = optDimensione.value; });

  inputImmagine.addEventListener("change", function () {
    var f = inputImmagine.files[0];
    inputImmagine.value = "";
    if (!f || !docJs) return;
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var w = 0.35;
        var h = w * (img.naturalHeight / img.naturalWidth) * (canvasBase.clientWidth / canvasBase.clientHeight);
        var ogg = { id: nuovoId(), tipo: "immagine", src: reader.result, x: (1 - w) / 2, y: Math.max(0, (1 - h) / 2), w: w, h: Math.min(h, 0.9) };
        pagine[paginaCorrente].oggetti.push(ogg);
        seleziona(ogg);
        messaggio("Immagine inserita: trascinala dove vuoi e ingrandiscila con la maniglia viola.", "ok");
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(f);
  });

  var idContatore = 0;
  function nuovoId() { return "ogg-" + (++idContatore) + "-" + Date.now(); }

  // Interazioni sul canvas di disegno (strumenti attivi).
  function frazioniDaEvento(e) {
    var rect = contenitore.getBoundingClientRect();
    return {
      u: (e.clientX - rect.left) / rect.width,
      v: (e.clientY - rect.top) / rect.height
    };
  }

  var disegnoCorrente = null, formaCorrente = null;
  canvasStrato.addEventListener("pointerdown", function (e) {
    if (!docJs) return;
    var p = frazioniDaEvento(e);
    e.preventDefault();
    if (strumento === "testo") {
      var ogg = {
        id: nuovoId(), tipo: "testo", testo: "Scrivi qui",
        x: Math.min(Math.max(p.u, 0), 0.95),
        baseV: Math.min(Math.max(p.v + (parseInt(optDimensione.value, 10) * 0.85) / vistaH, 0.02), 1),
        dimPt: parseInt(optDimensione.value, 10),
        colore: optColore.value, carattere: optCarattere.value
      };
      pagine[paginaCorrente].oggetti.push(ogg);
      impostaStrumento("seleziona");
      seleziona(ogg);
      return;
    }
    if (strumento === "modifica-testo") { modificaTesto(p); return; }
    if (strumento === "disegno" || strumento === "evidenziatore") {
      var ev = strumento === "evidenziatore";
      disegnoCorrente = {
        punti: [p], colore: ev ? "#ffe14d" : optColore.value,
        spessorePt: ev ? Math.max(parseInt(optDimensione.value, 10), 12) : Math.max(1, parseInt(optDimensione.value, 10) / 6),
        opacita: ev ? 0.35 : 1
      };
      pagine[paginaCorrente].tratti.push(disegnoCorrente);
      return;
    }
    if (["rettangolo", "ellisse", "linea", "copertura"].indexOf(strumento) >= 0) {
      formaCorrente = { x0: p.u, y0: p.v };
    }
  });
  canvasStrato.addEventListener("pointermove", function (e) {
    if (disegnoCorrente) {
      disegnoCorrente.punti.push(frazioniDaEvento(e));
      disegnaTratti();
    }
  });
  canvasStrato.addEventListener("pointerup", function (e) {
    if (disegnoCorrente) { disegnoCorrente = null; return; }
    if (formaCorrente) {
      var p = frazioniDaEvento(e);
      var x = Math.min(formaCorrente.x0, p.u), y = Math.min(formaCorrente.y0, p.v);
      var w = Math.abs(p.u - formaCorrente.x0), h = Math.abs(p.v - formaCorrente.y0);
      formaCorrente = null;
      if (w < 0.01 || h < 0.01) return;
      var ogg = {
        id: nuovoId(), tipo: "forma", forma: strumento, x: x, y: y, w: w, h: h,
        colore: strumento === "copertura" ? "#ffffff" : optColore.value,
        spessore: Math.max(1, Math.round(parseInt(optDimensione.value, 10) / 8)),
        riempimento: optRiempimento.checked
      };
      pagine[paginaCorrente].oggetti.push(ogg);
      seleziona(ogg);
    }
  });

  // ============================================================
  // MODIFICA TESTO — tocca una riga e riscrivila.
  // Trova la riga del livello testo di pdf.js sotto il tocco, la
  // copre con un rettangolo bianco e crea sopra una casella di
  // testo già riempita con il testo originale della riga.
  // ============================================================
  function modificaTesto(p) {
    var st = pagine[paginaCorrente];
    var migliore = null, areaMin = Infinity;
    st.righe.forEach(function (r) {
      var padU = 0.012, padV = 0.008;
      if (p.u >= r.u - padU && p.u <= r.u + r.w + padU && p.v >= r.v - padV && p.v <= r.v + r.h + padV) {
        var area = r.w * r.h;
        if (area < areaMin) { areaMin = area; migliore = r; }
      }
    });
    if (!migliore) {
      messaggio("In quel punto non ho trovato una riga di testo. «Modifica testo» funziona sui PDF con testo vero (non sulle pagine scansite come foto): in quel caso usa Copertura + Testo.", "errore");
      return;
    }
    var copertura = {
      id: nuovoId(), tipo: "forma", forma: "copertura",
      x: Math.max(0, migliore.u - 0.004), y: Math.max(0, migliore.v - 0.002),
      w: Math.min(1, migliore.w + 0.008), h: migliore.h + 0.004,
      colore: "#ffffff", spessore: 0, riempimento: true
    };
    var testo = {
      id: nuovoId(), tipo: "testo", testo: migliore.testo,
      x: migliore.u, baseV: migliore.baseV,
      dimPt: Math.round(migliore.dimPt) || parseInt(optDimensione.value, 10),
      colore: optColore.value, carattere: optCarattere.value
    };
    st.oggetti.push(copertura);
    st.oggetti.push(testo);
    impostaStrumento("seleziona");
    seleziona(testo);
    messaggio("Riga pronta da correggere: modifica il testo nella casella e poi scarica il PDF. La riga originale è coperta e il nuovo testo verrà inserito nella stessa posizione.", "ok");
  }

  // ============================================================
  // FIRMA (pannello con canvas, poi immagine sulla pagina)
  // ============================================================
  var ctxFirma = canvasFirma.getContext("2d");
  ctxFirma.lineWidth = 2.5; ctxFirma.lineCap = "round"; ctxFirma.strokeStyle = "#14213d";
  var firmando = false, firmaFatta = false;
  function posFirma(e) {
    var r = canvasFirma.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (canvasFirma.width / r.width), y: (e.clientY - r.top) * (canvasFirma.height / r.height) };
  }
  canvasFirma.addEventListener("pointerdown", function (e) {
    firmando = true; firmaFatta = true;
    var p = posFirma(e);
    ctxFirma.beginPath(); ctxFirma.moveTo(p.x, p.y);
    e.preventDefault();
  });
  canvasFirma.addEventListener("pointermove", function (e) {
    if (!firmando) return;
    var p = posFirma(e);
    ctxFirma.lineTo(p.x, p.y); ctxFirma.stroke();
  });
  canvasFirma.addEventListener("pointerup", function () { firmando = false; });
  $("btn-firma").addEventListener("click", function () {
    pannelloFirma.style.display = pannelloFirma.style.display === "none" ? "block" : "none";
    if (pannelloFirma.style.display === "block") pannelloFirma.scrollIntoView({ behavior: "smooth", block: "center" });
  });
  $("btn-firma-pulisci").addEventListener("click", function () {
    ctxFirma.clearRect(0, 0, canvasFirma.width, canvasFirma.height);
    firmaFatta = false;
  });
  $("btn-firma-annulla").addEventListener("click", function () { pannelloFirma.style.display = "none"; });
  $("btn-firma-inserisci").addEventListener("click", function () {
    if (!firmaFatta) { messaggio("Prima firma dentro il riquadro, poi inseriscila.", "errore"); return; }
    if (!docJs) { messaggio("Prima apri un PDF.", "errore"); return; }
    var w = 0.32;
    var h = w * (canvasFirma.height / canvasFirma.width) * (canvasBase.clientWidth / canvasBase.clientHeight);
    var ogg = { id: nuovoId(), tipo: "immagine", src: canvasFirma.toDataURL("image/png"), x: (1 - w) / 2, y: Math.max(0, 0.95 - h), w: w, h: h };
    pagine[paginaCorrente].oggetti.push(ogg);
    pannelloFirma.style.display = "none";
    seleziona(ogg);
    messaggio("Firma inserita: trascinala nel punto giusto e regolane la grandezza con la maniglia viola.", "ok");
  });

  // ============================================================
  // PAGINE: navigazione, ruota, elimina, aggiungi bianca
  // ============================================================
  $("btn-pagina-precedente").addEventListener("click", function () { mostraPagina(paginaCorrente - 1); });
  $("btn-pagina-successiva").addEventListener("click", function () { mostraPagina(paginaCorrente + 1); });

  // Ruotare la vista di 90° orari: un punto della vecchia vista
  // (u, v) nella nuova vista sta a (1 - v, u); larghezze e
  // altezze si scambiano. Vale per oggetti, tratti e baseline.
  function ruotaStatoPagina(st) {
    st.oggetti.forEach(function (o) {
      if (o.tipo === "testo") {
        var nx = 1 - o.baseV, nv = o.x;
        o.x = nx; o.baseV = nv;
      } else {
        var nx2 = 1 - (o.y + o.h), ny2 = o.x;
        o.x = nx2; o.y = ny2;
        var t = o.w; o.w = o.h; o.h = t;
      }
    });
    st.tratti.forEach(function (tr) {
      tr.punti = tr.punti.map(function (p) { return { u: 1 - p.v, v: p.u }; });
    });
    st.rot = (st.rot + 90) % 360;
    st.righe = [];
  }

  $("btn-ruota-pagina").addEventListener("click", async function () {
    if (!docLib) return;
    var paginaLib = docLib.getPage(paginaCorrente);
    var attuale = 0;
    try { attuale = paginaLib.getRotation().angle || 0; } catch (e) {}
    paginaLib.setRotation(PDFLib.degrees((attuale + 90) % 360));
    ruotaStatoPagina(pagine[paginaCorrente]);
    await ricaricaAnteprime();
    messaggio("Pagina ruotata di 90°.", "ok");
  });

  $("btn-elimina-pagina").addEventListener("click", async function () {
    if (!docLib) return;
    if (docLib.getPageCount() <= 1) { messaggio("Il documento ha una sola pagina: non posso eliminarla.", "errore"); return; }
    docLib.removePage(paginaCorrente);
    pagine.splice(paginaCorrente, 1);
    if (paginaCorrente >= pagine.length) paginaCorrente = pagine.length - 1;
    await ricaricaAnteprime();
    messaggio("Pagina eliminata.", "ok");
  });

  $("btn-aggiungi-pagina").addEventListener("click", async function () {
    if (!docLib) return;
    var nuova = docLib.insertPage(paginaCorrente + 1, [595.28, 841.89]); // A4 in punti
    void nuova;
    pagine.splice(paginaCorrente + 1, 0, { oggetti: [], tratti: [], rot: 0, righe: [] });
    paginaCorrente = paginaCorrente + 1;
    await ricaricaAnteprime();
    messaggio("Pagina bianca A4 aggiunta dopo quella corrente.", "ok");
  });

  // ============================================================
  // MODULI COMPILABILI (AcroForm, pdf-lib)
  // ============================================================
  function costruisciModuli() {
    campiModulo.innerHTML = "";
    campiValori = {};
    sezioneModuli.style.display = "none";
    if (!docLib) return;
    var form;
    try { form = docLib.getForm(); } catch (e) { return; }
    var campi = [];
    try { campi = form.getFields(); } catch (e) { return; }
    if (!campi.length) return;
    var P = PDFLib;
    campi.forEach(function (campo) {
      var nome = campo.getName();
      var wrap = document.createElement("div");
      var lab = document.createElement("label");
      lab.textContent = nome;
      var input = null;
      if (campo instanceof P.PDFTextField) {
        input = document.createElement(campo.isMultiline() ? "textarea" : "input");
        if (input.tagName === "INPUT") input.type = "text";
        try { input.value = campo.getText() || ""; } catch (e) {}
        campiValori[nome] = (function (el) { return function () { return el.value; }; })(input);
      } else if (campo instanceof P.PDFCheckBox) {
        input = document.createElement("input");
        input.type = "checkbox";
        try { input.checked = campo.isChecked(); } catch (e) {}
        lab.appendChild(document.createTextNode(" "));
        campiValori[nome] = (function (el) { return function () { return el.checked; }; })(input);
      } else if (campo instanceof P.PDFRadioGroup || campo instanceof P.PDFDropdown || campo instanceof P.PDFOptionList) {
        input = document.createElement("select");
        var vuoto = document.createElement("option");
        vuoto.value = ""; vuoto.textContent = "— lascia vuoto —";
        input.appendChild(vuoto);
        var sel = null;
        try { sel = campo.getSelected(); } catch (e) {}
        try {
          campo.getOptions().forEach(function (op) {
            var o = document.createElement("option");
            o.value = op; o.textContent = op;
            if (sel && sel.indexOf(op) >= 0) o.selected = true;
            input.appendChild(o);
          });
        } catch (e) {}
        campiValori[nome] = (function (el) { return function () { return el.value; }; })(input);
      } else {
        return; // pulsanti e firme digitali: non compilabili da qui
      }
      lab.appendChild(input);
      wrap.appendChild(lab);
      campiModulo.appendChild(wrap);
    });
    if (Object.keys(campiValori).length) sezioneModuli.style.display = "block";
  }

  // ============================================================
  // SALVATAGGIO (pdf-lib) e STAMPA
  // ============================================================
  // WinAnsi (font standard pdf-lib) non copre tutti i caratteri:
  // sostituiamo i più comuni e togliamo gli altri, per non bloccare
  // il salvataggio per un apostrofo tipografico o un simbolo.
  function testoSicuro(t) {
    return String(t || "")
      .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
      .replace(/–/g, "-").replace(/—/g, "-").replace(/…/g, "...")
      .replace(/[^\x20-\x7E\xA0-\xFF€]/g, "");
  }

  async function immagineIncorporata(src) {
    // Normalizza ogni immagine a PNG via canvas: vale per foto,
    // disegni e firma, di qualunque formato di partenza.
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        var cv = document.createElement("canvas");
        cv.width = img.naturalWidth; cv.height = img.naturalHeight;
        cv.getContext("2d").drawImage(img, 0, 0);
        cv.toBlob(function (b) {
          if (!b) { reject(new Error("immagine non leggibile")); return; }
          b.arrayBuffer().then(function (ab) { resolve(new Uint8Array(ab)); }, reject);
        }, "image/png");
      };
      img.onerror = reject;
      img.src = src;
    });
  }

  async function generaPdf() {
    if (!docLib) return null;
    var P = PDFLib;
    var lavoro = await P.PDFDocument.load(await docLib.save());
    var fontPerNome = {
      Helvetica: await lavoro.embedFont(P.StandardFonts.Helvetica),
      Times: await lavoro.embedFont(P.StandardFonts.TimesRoman),
      Courier: await lavoro.embedFont(P.StandardFonts.Courier)
    };
    // Moduli compilabili: applica i valori scritti dall'utente.
    var form;
    try { form = lavoro.getForm(); } catch (e) { form = null; }
    if (form) {
      Object.keys(campiValori).forEach(function (nome) {
        var valore = campiValori[nome]();
        try {
          var campo = form.getField(nome);
          if (campo instanceof P.PDFTextField) campo.setText(testoSicuro(valore == null ? "" : String(valore)));
          else if (campo instanceof P.PDFCheckBox) { if (valore) campo.check(); else campo.uncheck(); }
          else if (campo instanceof P.PDFRadioGroup || campo instanceof P.PDFDropdown || campo instanceof P.PDFOptionList) { if (valore) campo.select(valore); }
        } catch (e) {}
      });
      try { form.updateFieldAppearances(fontPerNome.Helvetica); } catch (e) {}
    }

    var pagineLib = lavoro.getPages();
    for (var i = 0; i < pagineLib.length; i++) {
      var paginaLib = pagineLib[i];
      var dim = dimensioniPaginaLib(paginaLib);
      var st = pagine[i];
      if (!st) continue;
      var pagConv = { W: dim.W, H: dim.H, rot: st.rot };
      var j;

      // Tratti a mano libera ed evidenziatore: segmenti tra punti.
      st.tratti.forEach(function (tr) {
        var col = hexRgb(tr.colore);
        for (j = 1; j < tr.punti.length; j++) {
          var a = vistaInPdf(pagConv, tr.punti[j - 1].u, tr.punti[j - 1].v);
          var b = vistaInPdf(pagConv, tr.punti[j].u, tr.punti[j].v);
          paginaLib.drawLine({
            start: a, end: b, thickness: tr.spessorePt,
            color: P.rgb(col.r, col.g, col.b), opacity: tr.opacita
          });
        }
      });

      // Oggetti, in ordine di inserimento (coperture sotto i testi).
      for (j = 0; j < st.oggetti.length; j++) {
        var ogg = st.oggetti[j];
        try {
          if (ogg.tipo === "forma") {
            var r = rettVistaInPdf(pagConv, ogg.x, ogg.y, ogg.w, ogg.h);
            var c = hexRgb(ogg.colore);
            if (ogg.forma === "copertura") {
              paginaLib.drawRectangle({ x: r.x, y: r.y, width: r.w, height: r.h, color: P.rgb(1, 1, 1), opacity: 1 });
            } else if (ogg.forma === "ellisse") {
              paginaLib.drawEllipse({
                x: r.x + r.w / 2, y: r.y + r.h / 2, xScale: r.w / 2, yScale: r.h / 2,
                borderColor: P.rgb(c.r, c.g, c.b), borderWidth: ogg.spessore,
                color: ogg.riempimento ? P.rgb(c.r, c.g, c.b) : undefined,
                opacity: ogg.riempimento ? 0.35 : 1
              });
            } else if (ogg.forma === "linea") {
              var p1 = vistaInPdf(pagConv, ogg.x, ogg.y);
              var p2 = vistaInPdf(pagConv, ogg.x + ogg.w, ogg.y + ogg.h);
              paginaLib.drawLine({ start: p1, end: p2, thickness: Math.max(ogg.spessore, 1), color: P.rgb(c.r, c.g, c.b) });
            } else {
              paginaLib.drawRectangle({
                x: r.x, y: r.y, width: r.w, height: r.h,
                borderColor: P.rgb(c.r, c.g, c.b), borderWidth: ogg.spessore,
                color: ogg.riempimento ? P.rgb(c.r, c.g, c.b) : undefined,
                opacity: ogg.riempimento ? 0.35 : 1
              });
            }
          } else if (ogg.tipo === "immagine") {
            var bytes = await immagineIncorporata(ogg.src);
            var imgLib = await lavoro.embedPng(bytes);
            var ri = rettVistaInPdf(pagConv, ogg.x, ogg.y, ogg.w, ogg.h);
            paginaLib.drawImage(imgLib, { x: ri.x, y: ri.y, width: ri.w, height: ri.h });
          } else if (ogg.tipo === "testo") {
            var pt = vistaInPdf(pagConv, ogg.x, ogg.baseV);
            var ct = hexRgb(ogg.colore);
            var font = fontPerNome[ogg.carattere] || fontPerNome.Helvetica;
            var R = ((pagConv.rot % 360) + 360) % 360;
            String(ogg.testo || "").split("\n").forEach(function (rigaTesto, k) {
              if (!rigaTesto) return;
              paginaLib.drawText(testoSicuro(rigaTesto), {
                x: pt.x, y: pt.y - k * ogg.dimPt * 1.15,
                size: ogg.dimPt, font: font,
                color: P.rgb(ct.r, ct.g, ct.b),
                rotate: P.degrees(R)
              });
            });
          }
        } catch (e) { /* un oggetto problematico non deve bloccare tutto il PDF */ }
      }
    }
    return await lavoro.save();
  }

  $("btn-scarica").addEventListener("click", async function () {
    if (!docLib) return;
    var btn = $("btn-scarica");
    btn.disabled = true;
    try {
      var bytes = await generaPdf();
      var blob = new Blob([bytes], { type: "application/pdf" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "pdf-modificato.pdf";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      messaggio("PDF modificato scaricato: lo trovi tra i tuoi download.", "ok");
    } catch (e) {
      messaggio("Non sono riuscito a creare il PDF: riprova, e se il problema resta prova con un file più piccolo.", "errore");
    } finally { btn.disabled = false; }
  });

  $("btn-stampa").addEventListener("click", async function () {
    if (!docLib) return;
    var btn = $("btn-stampa");
    btn.disabled = true;
    try {
      var bytes = await generaPdf();
      var blob = new Blob([bytes], { type: "application/pdf" });
      var url = URL.createObjectURL(blob);
      var w = window.open(url, "_blank");
      if (!w) {
        messaggio("Il browser ha bloccato la nuova scheda: consenti i popup per questo sito, oppure usa «Scarica PDF» e stampa il file scaricato.", "errore");
      } else {
        messaggio("Ho aperto il PDF risultante in una nuova scheda: da lì puoi stamparlo.", "ok");
      }
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    } catch (e) {
      messaggio("Non sono riuscito a preparare il PDF per la stampa: usa «Scarica PDF» e stampa il file.", "errore");
    } finally { btn.disabled = false; }
  });

  // Ridimensionamento finestra: ridisegna la pagina corrente.
  var timerResize = null;
  window.addEventListener("resize", function () {
    if (!docJs) return;
    clearTimeout(timerResize);
    timerResize = setTimeout(function () { mostraPagina(paginaCorrente); }, 250);
  });

  aggiornaStrumento();
})();
