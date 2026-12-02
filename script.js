const CLIENT_ID_KEY='sp_client_id';
const REDIRECT_URI = location.origin + location.pathname;
document.getElementById('redirectShow').textContent = REDIRECT_URI;

const savedClientId = localStorage.getItem(CLIENT_ID_KEY);
if(savedClientId) document.getElementById('clientIdInput').value = savedClientId;

function b64url(buf){
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
async function sha256(str){
  const data = new TextEncoder().encode(str);
  return await crypto.subtle.digest('SHA-256', data);
}
function randVerifier(){
  const arr = new Uint8Array(64);
  crypto.getRandomValues(arr);
  return b64url(arr.buffer);
}

async function startLogin(){
  const clientId = document.getElementById('clientIdInput').value.trim();
  if(!clientId){ alert('Entre ton Client ID Spotify d\'abord.'); return; }
  localStorage.setItem(CLIENT_ID_KEY, clientId);
  const verifier = randVerifier();
  localStorage.setItem('sp_verifier', verifier);
  const challenge = b64url(await sha256(verifier));
  const scope = 'user-top-read user-library-read';
  const params = new URLSearchParams({
    client_id: clientId, response_type:'code', redirect_uri:REDIRECT_URI,
    code_challenge_method:'S256', code_challenge:challenge, scope
  });
  location.href = 'https://accounts.spotify.com/authorize?' + params.toString();
}

async function exchangeCode(code){
  const clientId = localStorage.getItem(CLIENT_ID_KEY);
  const verifier = localStorage.getItem('sp_verifier');
  const body = new URLSearchParams({
    client_id:clientId, grant_type:'authorization_code', code,
    redirect_uri:REDIRECT_URI, code_verifier:verifier
  });
  const res = await fetch('https://accounts.spotify.com/api/token',{
    method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'}, body
  });
  const data = await res.json();
  if(data.access_token){
    localStorage.setItem('sp_token', data.access_token);
    history.replaceState({}, '', REDIRECT_URI);
    return true;
  }
  return false;
}

async function api(path){
  const token = localStorage.getItem('sp_token');
  const res = await fetch('https://api.spotify.com/v1'+path, {headers:{Authorization:'Bearer '+token}});
  if(res.status===401){ logout(); throw new Error('Session expirée, reconnecte-toi.'); }
  if(!res.ok){
    let detail = '';
    try{ const j = await res.json(); detail = j.error && j.error.message ? j.error.message : JSON.stringify(j); }catch(_){ detail = await res.text(); }
    throw new Error(`Erreur API Spotify (${res.status}) sur ${path} : ${detail}`);
  }
  if(res.status===204) return {};
  return res.json();
}

function logout(){
  localStorage.removeItem('sp_token');
  localStorage.removeItem('sp_verifier');
  location.reload();
}

function showError(msg){
  let banner = document.getElementById('errBanner');
  if(!banner){
    banner = document.createElement('div');
    banner.id = 'errBanner';
    banner.style.cssText = 'background:#e04f4f22;border:1px solid #e04f4f;color:#e04f4f;padding:12px;border-radius:10px;margin-bottom:14px;font-size:.9rem;white-space:pre-wrap';
    document.getElementById('app').insertBefore(banner, document.getElementById('setupCard'));
  }
  banner.textContent = msg;
}

let tracksPool = [];

async function afterLogin(){
  document.getElementById('setupCard').classList.add('hidden');
  document.getElementById('menuCard').classList.remove('hidden');
  try{
    const me = await api('/me');
    document.getElementById('userName').textContent = me.display_name || me.id || 'toi';
  }catch(e){
    console.error(e);
    showError('Impossible de récupérer ton profil : ' + e.message);
    return;
  }

  const byId = new Map();
  function addTracks(items){
    for(const t of (items||[])){
      if(t && t.id && t.album && t.album.images && t.album.images.length && !byId.has(t.id)){
        byId.set(t.id, t);
      }
    }
  }

  const attempts = [
    ['/me/top/tracks?limit=50&time_range=short_term', r => r.items],
    ['/me/top/tracks?limit=50&time_range=medium_term', r => r.items],
    ['/me/top/tracks?limit=50&time_range=long_term', r => r.items],
    ['/me/tracks?limit=50', r => (r.items||[]).map(i=>i.track)],
    ['/me/player/recently-played?limit=50', r => (r.items||[]).map(i=>i.track)],
  ];

  for(const [path, extract] of attempts){
    if(byId.size >= 8) break;
    try{
      const r = await api(path);
      addTracks(extract(r));
    }catch(e){
      console.warn('Échec sur', path, e.message);
    }
  }

  tracksPool = [...byId.values()];

  if(tracksPool.length < 4){
    showError(
      `Seulement ${tracksPool.length} titre(s) exploitable(s) trouvé(s) (top titres, titres likés et écoutes récentes confondus).\n`+
      `Écoute quelques morceaux sur Spotify ou ajoute des titres à ta bibliothèque (cœur ❤️), puis reconnecte-toi.\n`+
      `Si l'erreur persiste, regarde la console du navigateur (F12) pour voir le détail des erreurs API.`
    );
  }
}

function pickRandom(arr, n){
  const copy = [...arr];
  const out = [];
  while(out.length<n && copy.length){
    out.push(copy.splice(Math.floor(Math.random()*copy.length),1)[0]);
  }
  return out;
}

let coverScore = 0, coverRound = 0;
function renderCoverGame(){
  if(tracksPool.length<4){ showError('Pas assez de titres trouvés dans ton profil Spotify.'); return; }
  const card = document.getElementById('gameCard');
  card.classList.remove('hidden');
  const choices = pickRandom(tracksPool,4);
  const answer = choices[Math.floor(Math.random()*4)];
  coverRound++;
  card.innerHTML = `
    <p>Manche ${coverRound} — Score: <span class="score">${coverScore}</span></p>
    <div class="cover-wrap"><img id="coverImg" src="${answer.album.images[0].url}" style="filter:blur(22px)"></div>
    <div class="grid" id="choiceGrid"></div>
    <div class="row" style="margin-top:14px">
      <button class="secondary" id="backBtn">⬅ Menu</button>
      <button id="nextBtn" class="hidden">Suivant ➡</button>
    </div>`;
  const grid = document.getElementById('choiceGrid');
  choices.forEach(c=>{
    const b = document.createElement('button');
    b.textContent = `${c.name} — ${c.artists.map(a=>a.name).join(', ')}`;
    b.onclick = ()=>{
      document.getElementById('coverImg').style.filter='none';
      [...grid.children].forEach(x=>x.disabled=true);
      if(c.id===answer.id){ b.classList.add('correct'); coverScore++; }
      else{ b.classList.add('wrong'); [...grid.children].find(x=>x.textContent.startsWith(answer.name)).classList.add('correct'); }
      document.getElementById('nextBtn').classList.remove('hidden');
    };
    grid.appendChild(b);
  });
  document.getElementById('backBtn').onclick = showMenu;
  document.getElementById('nextBtn').onclick = renderCoverGame;
}

let popScore = 0;
function renderPopGame(){
  if(tracksPool.length<2){ showError('Pas assez de titres trouvés.'); return; }
  const card = document.getElementById('gameCard');
  card.classList.remove('hidden');
  const [a,b] = pickRandom(tracksPool,2);
  card.innerHTML = `
    <p>Quel titre est le PLUS populaire sur Spotify ? Score: <span class="score">${popScore}</span></p>
    <div class="grid">
      <button id="optA">${a.name} — ${a.artists[0].name}</button>
      <button id="optB">${b.name} — ${b.artists[0].name}</button>
    </div>
    <p class="hint" id="result"></p>
    <div class="row" style="margin-top:10px">
      <button class="secondary" id="backBtn2">⬅ Menu</button>
      <button id="nextBtn2" class="hidden">Suivant ➡</button>
    </div>`;
  function resolve(choice){
    const correct = a.popularity >= b.popularity ? a : b;
    document.getElementById('optA').disabled = true;
    document.getElementById('optB').disabled = true;
    document.getElementById('optA').classList.add(correct.id===a.id?'correct':'wrong');
    document.getElementById('optB').classList.add(correct.id===b.id?'correct':'wrong');
    document.getElementById('result').textContent = `Popularité: ${a.name} (${a.popularity}) vs ${b.name} (${b.popularity})`;
    if(choice.id===correct.id) popScore++;
    document.getElementById('nextBtn2').classList.remove('hidden');
  }
  document.getElementById('optA').onclick=()=>resolve(a);
  document.getElementById('optB').onclick=()=>resolve(b);
  document.getElementById('backBtn2').onclick = showMenu;
  document.getElementById('nextBtn2').onclick = renderPopGame;
}

function showMenu(){
  document.getElementById('gameCard').classList.add('hidden');
  document.getElementById('gameCard').innerHTML='';
}

document.getElementById('loginBtn').onclick = startLogin;
document.getElementById('logoutBtn').onclick = logout;
document.getElementById('gameCoverBtn').onclick = renderCoverGame;
document.getElementById('gamePopBtn').onclick = renderPopGame;

(async function init(){
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  if(code){
    const ok = await exchangeCode(code);
    if(ok) await afterLogin();
  } else if(localStorage.getItem('sp_token')){
    await afterLogin();
  }
})();
