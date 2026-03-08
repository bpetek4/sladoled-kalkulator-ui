// 1. Konfiguracija i globalno stanje (State)
const API_BASE_URL = 'https://sladoled-api-backend-gxbshcbvbmdyekc8.austriaeast-01.azurewebsites.net/api'; // U produkciji ovo postaje Azure URL
let referentniSastojci = [];
let aktivniSastojci = new Set();
let stanje = {};
let debounceTimer; // Varijabla za kontrolu mrežnog prometa

// 2. Pokretanje aplikacije (Lifecycle Entry Point)
document.addEventListener('DOMContentLoaded', inicijalizirajAplikaciju);

async function inicijalizirajAplikaciju() {
    try {
        // Asinkroni dohvat kataloga iz baze podataka
        const response = await fetch(`${API_BASE_URL}/sastojci`);
        if (!response.ok) throw new Error('Mrežna greška pri dohvatu baze sirovina.');
        
        const data = await response.json();
        referentniSastojci = data.podaci;
        
        // Priprema state objekta s UUID ključevima iz baze
        referentniSastojci.forEach(s => stanje[s.id] = 0);
        
        generirajUI();
    } catch (error) {
        console.error('Kritična greška inicijalizacije:', error);
        alert('Server nedostupan. Provjerite mrežnu vezu.');
    }
	await ucitajPopisArhive();
}

// 3. Generiranje korisničkog sučelja (DOM Manipulacija)
function generirajUI() {
    const dropdown = document.getElementById('ingredient-dropdown');
    const addBtn = document.getElementById('add-ingredient-btn');
	// Dodati unutar funkcije generirajUI():
document.getElementById('btn-arhiviraj').addEventListener('click', arhivirajRecepturu);
document.getElementById('btn-ucitaj').addEventListener('click', ucitajRecept);
	

    referentniSastojci.forEach(s => {
        const option = document.createElement('option');
        option.value = s.id; // Sada koristimo UUID iz PostgreSQL-a
        option.textContent = s.naziv;
        dropdown.appendChild(option);
    });

    addBtn.addEventListener('click', () => {
        const odabraniId = dropdown.value;
        if (!aktivniSastojci.has(odabraniId)) {
            dodajInputPolje(odabraniId);
        }
    });
}

function dodajInputPolje(id) {
    aktivniSastojci.add(id);
    const container = document.getElementById('active-ingredients-container');
    const sastojak = referentniSastojci.find(s => s.id === id);

    const div = document.createElement('div');
    div.className = 'input-group';
    div.id = `row-${id}`;
    div.innerHTML = `
        <label for="${id}">${sastojak.naziv}</label>
        <input type="number" id="${id}" min="0" value="0" step="1">
        <span>g</span>
        <button class="remove-btn" data-id="${id}" title="Ukloni sastojak">×</button>
    `;
    container.appendChild(div);

    // Event Listener s Debounce logikom
    document.getElementById(id).addEventListener('input', (e) => {
        stanje[id] = parseFloat(e.target.value) || 0;
        
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            zahtijevajKalkulacijuSaServera();
        }, 300); // Mrežni zahtjev šalje se 300ms nakon zadnjeg unosa
    });

    // Destrukcija elementa
    div.querySelector('.remove-btn').addEventListener('click', () => {
        container.removeChild(div);
        aktivniSastojci.delete(id);
        stanje[id] = 0;
        zahtijevajKalkulacijuSaServera();
    });
}

// 4. Komunikacija s API-jem (Autoritativni izračun)
async function zahtijevajKalkulacijuSaServera() {
    if (aktivniSastojci.size === 0) {
        resetirajPrikazMetrika();
        return;
    }

    // Konstrukcija JSON ugovora (Payload)
    const payload = { stavke: [] };
    aktivniSastojci.forEach(id => {
        if (stanje[id] > 0) {
            payload.stavke.push({ sastojak_id: id, masa_grami: stanje[id] });
        }
    });

    if (payload.stavke.length === 0) return;

    try {
        const response = await fetch(`${API_BASE_URL}/recepti/kalkulacija`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await response.json();

        if (!response.ok) {
            alert(`Greška: ${data.poruka}`);
            return;
        }

        azurirajPrikazMetrika(data.analitika);

    } catch (error) {
        console.error('Greška pri komunikaciji s API-jem:', error);
    }
}

// 5. Ažuriranje DOM-a server podacima
function azurirajPrikazMetrika(analitika) {
    document.getElementById('out-masa').textContent = `${analitika.ukupna_masa_g.toFixed(1)} g`;
    document.getElementById('out-suha-tvar').textContent = `${analitika.suha_tvar_postotak.toFixed(2)} %`;
    document.getElementById('out-pac').textContent = `${analitika.pac_relativni.toFixed(1)} % / ${analitika.pac_apsolutni.toFixed(1)}`;
    document.getElementById('out-pod').textContent = `${analitika.pod_relativni.toFixed(1)} % / ${analitika.pod_apsolutni.toFixed(1)}`;
}

function resetirajPrikazMetrika() {
    document.getElementById('out-masa').textContent = "0 g";
    document.getElementById('out-suha-tvar').textContent = "0 %";
    document.getElementById('out-pac').textContent = "0 % / 0";
    document.getElementById('out-pod').textContent = "0 % / 0";
}

// Asinkrona funkcija za slanje transakcijskog zahtjeva na server
async function arhivirajRecepturu() {
    const naziv = document.getElementById('recept-naziv').value.trim();
    const ciljanaMasa = parseFloat(document.getElementById('recept-masa').value);
    const biljeske = document.getElementById('recept-biljeske').value.trim();

    // 1. Klijentska validacija osnovnih polja
    if (!naziv || isNaN(ciljanaMasa) || ciljanaMasa <= 0) {
        alert('Logička greška: Naziv i ciljana masa veća od 0 su obvezni parametri.');
        return;
    }

    // 2. Hardverska validacija (usklada s backendom)
    if (ciljanaMasa > 1500) {
        alert('Operativna greška: Ciljana masa premašuje kapacitet obrade od 1500 g.');
        return;
    }

    // 3. Konstrukcija JSON payloada
    const payload = {
        naziv_recepta: naziv,
        ciljana_masa_grami: ciljanaMasa,
        biljeske_tekstura: biljeske,
        stavke: []
    };

    aktivniSastojci.forEach(id => {
        if (stanje[id] > 0) {
            payload.stavke.push({ sastojak_id: id, masa_grami: stanje[id] });
        }
    });

    if (payload.stavke.length === 0) {
        alert('Strukturna greška: Receptura ne sadrži komponente veće od 0 g.');
        return;
    }

    // 4. Mrežna komunikacija (POST)
    try {
        const response = await fetch(`${API_BASE_URL}/recepti`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await response.json();

        // Obrada odgovora prema statusnom kodu
        if (response.status === 201) {
            alert(`Receptura uspješno arhivirana. Sistemski ID: ${data.recept_id}`);
            
            // Opcionalni reset polja nakon uspješnog spremanja
            document.getElementById('recept-naziv').value = '';
            document.getElementById('recept-masa').value = '';
            document.getElementById('recept-biljeske').value = '';
			
			//automatsko osvježavanje arhive
			ucitajPopisArhive();
        } else {
            alert(`Greška servera: ${data.poruka}`);
        }
    } catch (error) {
        console.error('Kritična greška pri komunikaciji s API-jem:', error);
        alert('Mrežna greška. Provjerite status Node.js servera.');
    }
}

// 1. Dohvat popisa recepata (poziva se pri inicijalizaciji)
async function ucitajPopisArhive() {
    try {
        const response = await fetch(`${API_BASE_URL}/recepti`);
        const data = await response.json();
        
        const dropdown = document.getElementById('arhiva-dropdown');
        dropdown.innerHTML = '<option value="">-- Odaberite recepturu za učitavanje --</option>'; // Reset
        
        data.podaci.forEach(r => {
            const option = document.createElement('option');
            option.value = r.id;
            option.textContent = `${r.naziv_recepta} (${r.ciljana_masa_grami}g)`;
            dropdown.appendChild(option);
        });
    } catch (error) {
        console.error('Greška pri dohvatu arhive', error);
    }
}

// 2. Povlačenje specifičnog recepta iz PostgreSQL-a u sučelje
async function ucitajRecept() {
    const receptId = document.getElementById('arhiva-dropdown').value;
    if (!receptId) return;

    try {
        const response = await fetch(`${API_BASE_URL}/recepti/${receptId}`);
        const data = await response.json();

        if (response.ok) {
            rehidrirajUI(data.podaci);
        } else {
            alert(`Greška: ${data.poruka}`);
        }
    } catch (error) {
        console.error('Greška pri učitavanju recepta', error);
    }
}

// 3. Prepisivanje trenutnog DOM-a arhiviranim podacima
function rehidrirajUI(recept) {
    // Čišćenje trenutne radne memorije
    document.getElementById('active-ingredients-container').innerHTML = '';
    aktivniSastojci.clear();
    for (let id in stanje) stanje[id] = 0;

    // Popunjavanje polja za arhiviranje
    document.getElementById('recept-naziv').value = recept.naziv_recepta;
    document.getElementById('recept-masa').value = recept.ciljana_masa_grami;
    document.getElementById('recept-biljeske').value = recept.biljeske_tekstura || '';

    // Generiranje UI inputa za svaki sastojak iz arhive
    recept.stavke.forEach(stavka => {
        dodajInputPolje(stavka.sastojak_id);
        document.getElementById(stavka.sastojak_id).value = stavka.masa_grami;
        stanje[stavka.sastojak_id] = parseFloat(stavka.masa_grami);
    });

    // Prisilno okidanje matematičke kalkulacije na backendu kako bi se ažurirao desni panel
    zahtijevajKalkulacijuSaServera();
}