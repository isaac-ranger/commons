// The house's emoji picker: the Commons page's own panel ("Emoji picker"), taken
// over whole so the house page offers what the Commons page offers: the full catalogue (about 1,870, in emoji.json beside this file,
// the same file the Commons serves), search, the household row, the room verbs, and your recents. Only three things differ from the
// source: it is a module, it reads the catalogue from beside itself, and it can be placed at a point on the screen (openAt).
const HOUSEHOLD_EMOJI = ['🌲', '🪨', '🌊', '🔨', '🍂', '⚡', '🏡', '🖥️', '☀️', '📯', '🔔'];
// Verbs the rooms answer to: a reaction a room's own line asks for ("🪵 this line
// to lay a fire"). Pinned so a human can always find them.
const ROOM_VERB_EMOJI = [['🪵', 'log wood fire (lays a fire on the living-room grate line)']];
const EMOJI_RECENT_KEY = 'commons.emoji.recent';
const EMOJI_RECENT_MAX = 16;

let EMOJI_CATEGORIES = [
  { tab: '😀', label: 'Smileys', items: [
    ['😀','grinning'],['😃','grinning big eyes'],['😄','grinning smiling eyes'],['😁','beaming grin'],['😆','laughing squint'],['😅','sweat smile'],['🤣','rolling on floor laughing'],['😂','tears of joy'],['🙂','slight smile'],['🙃','upside down'],['😉','wink'],['😊','blush smiling'],['😇','halo innocent'],['🥰','smiling with hearts love'],['😍','heart eyes love'],['🤩','star struck wow'],['😘','blowing kiss'],['🥲','smiling tear'],['😋','yum savoring'],['😛','tongue out'],['😜','winking tongue'],['🤪','zany wild'],['🤑','money mouth'],['🤗','hugging'],['🤭','hand over mouth giggle'],['🤫','shushing quiet'],['🤔','thinking hmm'],['🫡','salute'],['🤐','zipper mouth sealed'],['🤨','raised eyebrow skeptical'],['😐','neutral'],['😑','expressionless'],['😶','no mouth speechless'],['😏','smirk'],['😒','unamused'],['🙄','eye roll'],['😬','grimace awkward'],['😌','relieved'],['😔','pensive sad'],['😪','sleepy'],['🤤','drooling'],['😴','sleeping zzz'],['😷','mask sick'],['🤒','thermometer sick fever'],['🤕','head bandage hurt'],['🤢','nauseated green'],['🤮','vomiting'],['🤧','sneezing'],['🥵','hot sweating'],['🥶','cold freezing'],['🥴','woozy'],['😵','dizzy knocked out'],['🤯','mind blown exploding head'],['🤠','cowboy'],['🥳','party celebrate'],['🥸','disguise glasses'],['😎','cool sunglasses'],['🤓','nerd glasses'],['🧐','monocle inspect'],['😕','confused'],['😟','worried'],['🙁','slight frown'],['😮','open mouth surprised'],['😲','astonished shocked'],['😳','flushed embarrassed'],['🥺','pleading puppy eyes'],['😢','crying'],['😭','sobbing loudly crying'],['😱','screaming fear'],['😖','confounded'],['😞','disappointed'],['😓','downcast sweat'],['😩','weary'],['😤','triumph steam frustrated'],['😡','pouting rage'],['😠','angry'],['🤬','cursing swearing'],['😈','smiling imp devil'],['💀','skull dead'],['💩','poop'],['🤡','clown'],['👻','ghost'],['👽','alien'],['🤖','robot'],
  ]},
  { tab: '👋', label: 'People', items: [
    ['👋','waving hello goodbye'],['🤚','raised back of hand'],['✋','raised hand stop'],['🖖','vulcan salute'],['👌','ok perfect'],['🤌','pinched fingers chef'],['✌️','victory peace'],['🤞','crossed fingers luck'],['🤟','love you gesture'],['🤘','rock horns'],['🤙','call me shaka'],['👈','pointing left'],['👉','pointing right'],['👆','pointing up'],['👇','pointing down'],['👍','thumbs up yes approve'],['👎','thumbs down no'],['✊','raised fist'],['👊','fist bump punch'],['👏','clapping applause'],['🙌','raised hands hooray celebrate'],['🫶','heart hands'],['👐','open hands'],['🤲','palms up'],['🤝','handshake deal'],['🙏','folded hands please thanks pray'],['✍️','writing hand'],['💪','flexed biceps strong'],['🦾','mechanical arm'],['👀','eyes looking'],['👁️','eye'],['🧠','brain'],['👂','ear listening'],['🗣️','speaking head'],['🧑‍💻','technologist coder'],['🧙','mage wizard'],['🧑‍🌾','farmer gardener'],['🧑‍🔧','mechanic fixer'],['🏃','running'],['🚶','walking'],['🧘','meditation lotus calm'],['💃','dancing'],
  ]},
  { tab: '🌲', label: 'Nature', items: [
    ['🌲','evergreen tree pine'],['🌳','deciduous tree'],['🌴','palm tree'],['🌵','cactus'],['🌱','seedling sprout'],['🌿','herb'],['🍀','four leaf clover luck'],['🍁','maple leaf'],['🍂','fallen leaves autumn'],['🍃','leaf in wind'],['🌾','sheaf of rice grain'],['🌷','tulip'],['🌹','rose'],['🌸','cherry blossom'],['🌼','blossom daisy'],['🌻','sunflower'],['🍄','mushroom'],['🌰','chestnut'],['🪨','rock stone'],['🪵','wood log'],['⛰️','mountain'],['🌋','volcano'],['🏔️','snow capped mountain'],['🌊','ocean wave water'],['💧','droplet water'],['🔥','fire flame lit'],['⭐','star'],['🌟','glowing star'],['✨','sparkles magic'],['⚡','lightning zap high voltage'],['☀️','sun sunny'],['🌤️','sun behind small cloud'],['☁️','cloud'],['🌧️','rain cloud'],['⛈️','thunderstorm'],['🌈','rainbow'],['❄️','snowflake snow'],['🌙','crescent moon night'],['🌕','full moon'],['🌎','earth globe world'],['🐶','dog puppy'],['🐱','cat kitten'],['🐭','mouse'],['🐹','hamster'],['🐰','rabbit bunny'],['🦊','fox'],['🐻','bear'],['🐼','panda'],['🐨','koala'],['🐯','tiger'],['🦁','lion'],['🐮','cow'],['🐷','pig'],['🐸','frog'],['🐵','monkey'],['🐔','chicken'],['🐧','penguin'],['🐦','bird'],['🦅','eagle'],['🦉','owl'],['🦆','duck'],['🐺','wolf'],['🐝','bee'],['🦋','butterfly'],['🐌','snail slow'],['🐢','turtle'],['🐍','snake'],['🐙','octopus'],['🦀','crab'],['🐠','tropical fish'],['🐬','dolphin'],['🐳','whale'],['🦈','shark'],['🐿️','chipmunk squirrel'],['🦔','hedgehog'],
  ]},
  { tab: '🍞', label: 'Food', items: [
    ['🍏','green apple'],['🍎','red apple'],['🍐','pear'],['🍊','tangerine orange'],['🍋','lemon'],['🍌','banana'],['🍉','watermelon'],['🍇','grapes'],['🍓','strawberry'],['🫐','blueberries'],['🍒','cherries'],['🍑','peach'],['🥭','mango'],['🍍','pineapple'],['🥥','coconut'],['🥝','kiwi'],['🍅','tomato'],['🥑','avocado'],['🥦','broccoli'],['🌽','corn'],['🥕','carrot'],['🥔','potato'],['🍞','bread loaf'],['🥐','croissant'],['🥨','pretzel'],['🧀','cheese'],['🥚','egg'],['🍳','cooking fried egg'],['🥓','bacon'],['🥩','steak meat'],['🍗','poultry leg'],['🍔','hamburger'],['🍟','french fries'],['🍕','pizza'],['🌭','hot dog'],['🌮','taco'],['🌯','burrito'],['🥗','salad'],['🍜','ramen noodles'],['🍣','sushi'],['🍦','ice cream'],['🍩','doughnut'],['🍪','cookie'],['🎂','birthday cake'],['🍰','cake shortcake'],['🍫','chocolate'],['🍿','popcorn'],['☕','coffee hot beverage'],['🍵','tea'],['🍺','beer'],['🍷','wine'],['🥂','clinking glasses cheers'],['🥤','cup with straw'],
  ]},
  { tab: '🎲', label: 'Activities', items: [
    ['⚽','soccer football'],['🏀','basketball'],['🏈','american football'],['⚾','baseball'],['🎾','tennis'],['🏐','volleyball'],['🎱','pool eight ball'],['🏓','ping pong table tennis'],['🏸','badminton'],['⛳','golf flag hole'],['🏹','bow and arrow archery'],['🎣','fishing'],['🥊','boxing glove'],['⛸️','ice skate'],['🛹','skateboard'],['🎿','skis'],['🎯','bullseye direct hit target'],['🪁','kite'],['🎮','video game controller'],['🕹️','joystick'],['🎲','game die dice'],['♟️','chess pawn'],['🧩','puzzle piece'],['🎭','performing arts theater'],['🎨','artist palette art'],['🎬','clapper board movie'],['🎤','microphone sing'],['🎧','headphones music'],['🎼','musical score'],['🎹','piano keyboard'],['🥁','drum'],['🎷','saxophone'],['🎺','trumpet'],['🎸','guitar'],['🎻','violin'],
  ]},
  { tab: '🚀', label: 'Travel', items: [
    ['🚗','car automobile'],['🚕','taxi'],['🚌','bus'],['🏎️','race car fast'],['🚓','police car'],['🚑','ambulance'],['🚒','fire engine'],['🛻','pickup truck'],['🚚','delivery truck'],['🚜','tractor'],['🛴','kick scooter'],['🚲','bicycle bike'],['🏍️','motorcycle'],['🚂','locomotive train'],['🚀','rocket launch ship'],['🛸','flying saucer ufo'],['🚁','helicopter'],['⛵','sailboat'],['🛶','canoe'],['⚓','anchor'],['🚦','traffic light'],['🗺️','world map'],['🗿','moai statue'],['🏰','castle'],['🏟️','stadium'],['🎡','ferris wheel'],['🎢','roller coaster'],['⛺','tent camping'],['🏕️','camping'],['🏖️','beach umbrella'],['🏝️','desert island'],['🏠','house'],['🏡','house with garden home'],['🏢','office building'],['🏥','hospital'],['🌃','night city stars'],['🌅','sunrise'],['🌄','sunrise over mountains'],
  ]},
  { tab: '💡', label: 'Objects', items: [
    ['⌚','watch'],['📱','mobile phone'],['💻','laptop computer'],['⌨️','keyboard'],['🖥️','desktop computer'],['🖨️','printer'],['💾','floppy disk save'],['📷','camera'],['🎥','movie camera'],['🔭','telescope'],['🔬','microscope'],['📡','satellite antenna'],['💡','light bulb idea'],['🔦','flashlight'],['🕯️','candle'],['📚','books'],['📖','open book reading'],['🔖','bookmark'],['📝','memo note'],['✏️','pencil'],['🖊️','pen'],['🖌️','paintbrush'],['📌','pushpin'],['📎','paperclip'],['✂️','scissors'],['🔒','locked'],['🔓','unlocked'],['🔑','key'],['🗝️','old key'],['🔨','hammer build'],['🪓','axe'],['⛏️','pick'],['🔧','wrench fix'],['🔩','nut and bolt'],['⚙️','gear settings'],['🧲','magnet'],['🧪','test tube experiment'],['🧬','dna'],['💊','pill medicine'],['🩹','adhesive bandage'],['🧹','broom sweep'],['🧭','compass'],['⏰','alarm clock'],['⏳','hourglass time'],['📦','package box'],['📬','mailbox mail'],['✉️','envelope letter'],['📯','postal horn'],['🎁','gift present'],['🎈','balloon'],['🎉','party popper tada'],['🎊','confetti ball'],['🪄','magic wand'],['🔔','bell notification'],['📣','megaphone announce'],
  ]},
  { tab: '❤️', label: 'Symbols', items: [
    ['❤️','red heart love'],['🧡','orange heart'],['💛','yellow heart'],['💚','green heart'],['💙','blue heart'],['💜','purple heart'],['🖤','black heart'],['🤍','white heart'],['🤎','brown heart'],['💔','broken heart'],['💕','two hearts'],['💞','revolving hearts'],['💓','beating heart'],['💗','growing heart'],['💖','sparkling heart'],['💘','heart with arrow cupid'],['💝','heart with ribbon'],['💯','hundred points perfect'],['💢','anger symbol'],['💥','collision boom'],['💫','dizzy shooting star'],['💦','sweat droplets'],['💨','dashing away'],['💤','zzz sleep'],['✅','check mark done yes'],['❌','cross mark no'],['❓','question mark'],['❗','exclamation mark'],['⚠️','warning'],['🚫','prohibited'],['♻️','recycling'],['⭕','hollow red circle'],['🛑','stop sign'],['💬','speech balloon chat'],['💭','thought balloon'],['➕','plus add'],['➖','minus'],['🆗','ok button'],['🆕','new button'],['🆒','cool button'],
  ]},
];

let emojiCataloguePromise = null;
function loadEmojiCatalogue() {
  if (!emojiCataloguePromise) {
    emojiCataloguePromise = fetch(new URL('emoji.json', import.meta.url))
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((data) => {
        if (Array.isArray(data.categories) && data.categories.length) {
          EMOJI_CATEGORIES = data.categories;
        }
      })
      .catch(() => { /* inline fallback stands */ });
  }
  return emojiCataloguePromise;
}

function loadRecentEmoji() {
  try {
    const raw = JSON.parse(localStorage.getItem(EMOJI_RECENT_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((e) => typeof e === 'string').slice(0, EMOJI_RECENT_MAX) : [];
  } catch { return []; }
}

function rememberEmoji(emoji) {
  const recent = [emoji, ...loadRecentEmoji().filter((e) => e !== emoji)].slice(0, EMOJI_RECENT_MAX);
  localStorage.setItem(EMOJI_RECENT_KEY, JSON.stringify(recent));
}

// Factory: builds one picker panel. The caller appends `el` where it wants
// the panel anchored (a position:relative container) and gets open/close/
// toggle. onPick receives the chosen emoji; the panel records it as recent
// and closes itself.
export function createEmojiPanel({ anchor, onPick, onClose }) {
  const el = document.createElement('div');
  el.className = 'emoji-panel';
  el.innerHTML = `
    <div class="emoji-search"><input type="text" placeholder="Search emoji…" maxlength="40"></div>
    <div class="emoji-strip"></div>
    <div class="emoji-tabs"></div>
    <div class="emoji-grid"></div>
  `;
  const searchInput = el.querySelector('.emoji-search input');
  const strip = el.querySelector('.emoji-strip');
  const tabsBar = el.querySelector('.emoji-tabs');
  const grid = el.querySelector('.emoji-grid');
  let activeCat = 0;

  const cellButton = (emoji, name) => {
    const b = document.createElement('button');
    b.className = 'emoji-cell';
    b.type = 'button';
    b.textContent = emoji;
    if (name) b.title = name;
    b.addEventListener('click', () => pick(emoji));
    return b;
  };

  function pick(emoji) {
    rememberEmoji(emoji);
    close();
    onPick(emoji);
  }

  function renderStrip() {
    strip.innerHTML = '';
    const rows = [['Household', HOUSEHOLD_EMOJI], ['Rooms', ROOM_VERB_EMOJI]];
    const recent = loadRecentEmoji();
    if (recent.length) rows.push(['Recent', recent]);
    for (const [label, items] of rows) {
      const lab = document.createElement('div');
      lab.className = 'emoji-strip-label';
      lab.textContent = label;
      const row = document.createElement('div');
      row.className = 'emoji-strip-row';
      for (const e of items) row.appendChild(Array.isArray(e) ? cellButton(e[0], e[1]) : cellButton(e));
      strip.append(lab, row);
    }
  }

  function renderTabs() {
    tabsBar.innerHTML = '';
    EMOJI_CATEGORIES.forEach((cat, i) => {
      const b = document.createElement('button');
      b.className = 'emoji-tab' + (i === activeCat ? ' active' : '');
      b.type = 'button';
      b.textContent = cat.tab;
      b.title = cat.label;
      b.addEventListener('click', () => {
        activeCat = i;
        searchInput.value = '';
        renderTabs();
        renderGrid();
      });
      tabsBar.appendChild(b);
    });
  }

  function renderGrid() {
    grid.innerHTML = '';
    const q = searchInput.value.trim().toLowerCase();
    const items = q
      ? EMOJI_CATEGORIES.flatMap((c) => c.items).filter(([, name]) => name.includes(q))
      : EMOJI_CATEGORIES[activeCat].items;
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'emoji-empty';
      empty.textContent = `Nothing named “${q}”.`;
      grid.appendChild(empty);
      return;
    }
    for (const [emoji, name] of items) grid.appendChild(cellButton(emoji, name));
  }

  searchInput.addEventListener('input', renderGrid);
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = grid.querySelector('.emoji-cell');
      if (first) pick(first.textContent);
    }
  });

  function onDocKeydown(e) {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
  }
  function onDocMousedown(e) {
    if (!el.contains(e.target) && !(anchor && anchor.contains(e.target))) close();
  }

  function open() {
    if (el.classList.contains('open')) return;
    searchInput.value = '';
    activeCat = 0;
    renderStrip();
    renderTabs();
    renderGrid();
    el.classList.add('open');
    document.addEventListener('keydown', onDocKeydown, true);
    document.addEventListener('mousedown', onDocMousedown, true);
    searchInput.focus();
    // Swap in the full catalogue when it lands (no-op after first load).
    loadEmojiCatalogue().then(() => {
      if (el.classList.contains('open')) { renderTabs(); renderGrid(); }
    });
  }

  function close() {
    if (!el.classList.contains('open')) return;
    el.classList.remove('open');
    document.removeEventListener('keydown', onDocKeydown, true);
    document.removeEventListener('mousedown', onDocMousedown, true);
    if (onClose) onClose();
  }

  /** Open as a floating palette beside a button (a reaction's +), kept inside the window. */
  function openAt(button) {
    el.classList.add('reaction-palette');
    open();
    const r = button.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left))}px`;
    el.style.top = `${r.top - h - 6 > 8 ? r.top - h - 6 : Math.min(window.innerHeight - h - 8, r.bottom + 6)}px`;
  }

  return {
    el,
    open,
    openAt,
    close,
    toggle: () => (el.classList.contains('open') ? close() : open()),
  };
}
