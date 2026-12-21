// Barre latérale : état « réduite » mémorisé dans ce navigateur, appliqué avant l'affichage pour éviter un saut de mise en page.
try { if (localStorage.getItem("adm-side") === "c") document.documentElement.classList.add("side-c"); } catch { /* stockage indisponible */ }
