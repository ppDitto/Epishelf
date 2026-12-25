const STORAGE_KEY = 'epishelf-shows-v1';
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
const makeId = () => crypto.randomUUID?.() ?? `show-${Date.now()}-${Math.random().toString(16).slice(2)}`;
const SAMPLE_IDS = new Set(['sample-1', 'sample-2', 'sample-3']);
const TV_LIBRARY_ID = 'library-tv';
const BOOK_LIBRARY_ID = 'library-books';
const TV_PLATFORM_OPTIONS = ['CLIFF', 'Novela Play', 'Hitwo', 'Youtube'];
const BOOK_PLATFORM_OPTIONS = ['晋江', '长佩'];
const CUSTOM_PLATFORMS_KEY = 'epishelf-custom-platforms-v1';
const CUSTOM_CATEGORIES_KEY = 'epishelf-custom-categories-v1';
const CUSTOM_LIBRARY_OPTIONS_KEY = 'epishelf-custom-library-options-v2';
const LIBRARIES_KEY = 'epishelf-libraries-v1';
const ACTIVE_LIBRARY_KEY = 'epishelf-active-library-v1';

let libraries = loadLibraries();
let activeLibraryId = localStorage.getItem(ACTIVE_LIBRARY_KEY);
if (!libraries.some(library=>library.id===activeLibraryId)) activeLibraryId=libraries[0].id;
let shows = activeLibrary().shows;
let deferredInstallPrompt = null;
let editorPlatformCounts = {};
let editorWatchedEpisodes = new Set();
let editorCategories = new Set();
let editorBookRead = false;
let editorSerializationStatus = 'ongoing';
let customLibraryOptions = loadLibraryOptionLists();
let filterPlatforms = new Set();
let filterCategories = new Set();
let filterStatuses = new Set();
let selectedCalendarDate = null;
let exportKind = 'backup';
let pendingImportData = null;
rememberCustomOptionsFromShows(shows);

function loadOptionList(key) {
  try { const value=JSON.parse(localStorage.getItem(key)); return Array.isArray(value) ? [...new Set(value.map(String).filter(Boolean))] : []; } catch (_) { return []; }
}

function persistOptionLists() {
  localStorage.setItem(CUSTOM_LIBRARY_OPTIONS_KEY,JSON.stringify(customLibraryOptions));
}

function loadLibraryOptionLists() {
  try {
    const stored=JSON.parse(localStorage.getItem(CUSTOM_LIBRARY_OPTIONS_KEY));
    if (stored && typeof stored==='object') return {
      [TV_LIBRARY_ID]:{platforms:[...new Set(stored[TV_LIBRARY_ID]?.platforms || [])],categories:[...new Set(stored[TV_LIBRARY_ID]?.categories || [])],removedPlatforms:[...new Set(stored[TV_LIBRARY_ID]?.removedPlatforms || [])]},
      [BOOK_LIBRARY_ID]:{platforms:[...new Set(stored[BOOK_LIBRARY_ID]?.platforms || [])],categories:[...new Set(stored[BOOK_LIBRARY_ID]?.categories || [])],removedPlatforms:[...new Set(stored[BOOK_LIBRARY_ID]?.removedPlatforms || [])]}
    };
  } catch (_) {}
  const migrated={
    [TV_LIBRARY_ID]:{platforms:loadOptionList(CUSTOM_PLATFORMS_KEY),categories:loadOptionList(CUSTOM_CATEGORIES_KEY),removedPlatforms:[]},
    [BOOK_LIBRARY_ID]:{platforms:[],categories:[],removedPlatforms:[]}
  };
  libraries.forEach(library=>{
    const builtIns=library.id===BOOK_LIBRARY_ID ? BOOK_PLATFORM_OPTIONS : TV_PLATFORM_OPTIONS;
    const target=migrated[library.id];
    library.shows.forEach(show=>{
      target.platforms.push(...show.platforms.map(platform=>platform.name).filter(name=>!builtIns.includes(name)));
      target.categories.push(...show.categories);
    });
    target.platforms=[...new Set(target.platforms)]; target.categories=[...new Set(target.categories)];
  });
  return migrated;
}

function currentCustomOptions(libraryId=activeLibraryId) { return customLibraryOptions[libraryId]; }

function rememberCustomOptionsFromShows(records,libraryId=activeLibraryId) {
  const target=currentCustomOptions(libraryId); const builtIns=libraryId===BOOK_LIBRARY_ID ? BOOK_PLATFORM_OPTIONS : TV_PLATFORM_OPTIONS;
  const platforms=records.flatMap(show=>(show.platforms || []).map(platform=>platform.name)).filter(name=>name && !builtIns.includes(name));
  const categories=records.flatMap(show=>show.categories || []).filter(Boolean);
  target.platforms=[...new Set([...target.platforms,...platforms])]; target.categories=[...new Set([...target.categories,...categories])];
  persistOptionLists();
}

function loadLibraries() {
  let storedLibraries=[];
  try {
    const stored=JSON.parse(localStorage.getItem(LIBRARIES_KEY));
    if (Array.isArray(stored)) storedLibraries=stored;
  } catch (_) {}
  let tvShows=[]; let bookShows=[];
  if (storedLibraries.length) {
    storedLibraries.forEach((library,index)=>{
      const sourceRecords=Array.isArray(library.shows) ? library.shows.filter(show=>!SAMPLE_IDS.has(show.id)) : [];
      const records=sourceRecords.map(normalizeShow);
      const isBook=library.id===BOOK_LIBRARY_ID || /书/.test(String(library.name || ''));
      if (isBook) bookShows.push(...records.map((show,recordIndex)=>normalizeForLibrary(show,BOOK_LIBRARY_ID,sourceRecords[recordIndex]))); else tvShows.push(...records);
    });
  } else tvShows=loadShows();
  const dedupe=records=>[...new Map(records.map(show=>[show.id,show])).values()];
  const fixed=[{id:TV_LIBRARY_ID,name:'剧库',shows:dedupe(tvShows)},{id:BOOK_LIBRARY_ID,name:'书库',shows:dedupe(bookShows)}];
  localStorage.setItem(LIBRARIES_KEY,JSON.stringify(fixed));
  return fixed;
}

function activeLibrary() { return libraries.find(library=>library.id===activeLibraryId) || libraries[0]; }

function normalizeForLibrary(show,libraryId,source=show) {
  const normalized=show?.platforms && show?.watchedEpisodes && show?.upcoming ? show : normalizeShow(show);
  if (libraryId!==BOOK_LIBRARY_ID) return normalized;
  normalized.serializationStatus=['ongoing','completed'].includes(source?.serializationStatus) ? source.serializationStatus : 'completed';
  normalized.read=Object.hasOwn(source || {},'read') ? Boolean(source.read) : normalized.watchedEpisodes.length>0;
  normalized.platforms=normalized.platforms.map(platform=>({...platform,episodes:0})); normalized.watchedEpisodes=[]; normalized.upcoming=[];
  return normalized;
}

function switchLibrary(id) {
  if (!libraries.some(library=>library.id===id)) return;
  persist(); activeLibraryId=id; localStorage.setItem(ACTIVE_LIBRARY_KEY,id); shows=activeLibrary().shows;
  filterPlatforms.clear(); filterCategories.clear(); filterStatuses.clear(); $('#searchInput').value=''; render(); renderLibraryManager(); closeSheets();
}

function persistLibraries() {
  localStorage.setItem(LIBRARIES_KEY,JSON.stringify(libraries));
  localStorage.setItem(ACTIVE_LIBRARY_KEY,activeLibraryId);
}

function renderLibraryManager() {
  $('#libraryManagerList').innerHTML=libraries.map(library=>`<div class="library-manager-row ${library.id===activeLibraryId?'active':''}"><button type="button" class="library-switch" data-library-id="${escapeHtml(library.id)}"><span>${library.id===activeLibraryId?'✓':'○'}</span><div><b>${escapeHtml(library.name)}</b><small>${library.shows.length} 条记录</small></div></button></div>`).join('');
  $$('#libraryManagerList [data-library-id]').forEach(button=>button.onclick=()=>switchLibrary(button.dataset.libraryId));
}

function defaultPlatformOptionsForLibrary(libraryId=activeLibraryId) { return libraryId===BOOK_LIBRARY_ID ? BOOK_PLATFORM_OPTIONS : TV_PLATFORM_OPTIONS; }
function platformOptionsForActiveLibrary() { const custom=currentCustomOptions(); return defaultPlatformOptionsForLibrary().filter(name=>!custom.removedPlatforms.includes(name)); }

function loadShows() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (Array.isArray(stored)) {
      const cleaned = stored.filter(show => !SAMPLE_IDS.has(show.id)).map(normalizeShow);
      if (cleaned.length !== stored.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
      return cleaned;
    }
  } catch (_) {}
  localStorage.setItem(STORAGE_KEY, '[]');
  return [];
}

function normalizeShow(show) {
  const platforms = Array.isArray(show.platforms) ? show.platforms.map(p => ({name:String(p.name || ''), episodes:Math.max(0,Number(p.episodes || 0))})).filter(p => p.name) : [];
  const oldWatched = Math.max(0, Number(show.watched || 0));
  const watchedEpisodes = Array.isArray(show.watchedEpisodes)
    ? [...new Set(show.watchedEpisodes.map(Number).filter(number => number > 0))].sort((a,b) => a-b)
    : Array.from({length:oldWatched}, (_, index) => index + 1);
  const upcoming = Array.isArray(show.upcoming) ? show.upcoming.map(item => ({
    id:item.id || makeId(),
    platforms:(Array.isArray(item.platforms) ? item.platforms : item.platform === '全平台' ? platforms.map(platform=>platform.name) : item.platform ? [item.platform] : platforms.map(platform=>platform.name)).filter(name => platforms.some(platform=>platform.name===name)),
    episode:Math.max(1,Number(item.episode || 1)), time:item.time || null
  })).filter(item => dateParts(item.time) && item.platforms.length) : (show.nextTime ? [{id:makeId(),platforms:platforms.map(platform=>platform.name),episode:Math.max(1,Number(show.nextEpisode || 1)),time:show.nextTime}] : []);
  return {
    id: show.id || makeId(), title: String(show.title || '未命名电视剧'),
    platforms, categories:Array.isArray(show.categories) ? [...new Set(show.categories.map(String).filter(Boolean))] : [], watchedEpisodes, upcoming, read:Boolean(show.read), serializationStatus:['ongoing','completed'].includes(show.serializationStatus)?show.serializationStatus:'ongoing'
  };
}

function currentEpisodeCount(show) { return Math.max(0, ...show.platforms.map(platform => platform.episodes)); }
function nextUpcoming(show) { return [...show.upcoming].filter(item => dateParts(item.time)).sort((a,b) => new Date(a.time) - new Date(b.time))[0] || null; }
function displayEpisodeCount(show) { return show.serializationStatus==='ongoing' ? Math.max(currentEpisodeCount(show), 0, ...show.upcoming.map(item => item.episode)) : currentEpisodeCount(show); }

function releaseDueEpisodes() {
  const now = Date.now(); let changed = false;
  shows.filter(show=>show.serializationStatus==='ongoing').forEach(show => {
    const due = show.upcoming.filter(item => dateParts(item.time)?.getTime() <= now);
    if (!due.length) return;
    due.forEach(item => {
      const targets = show.platforms.filter(entry => item.platforms.includes(entry.name));
      targets.forEach(platform => { platform.episodes = Math.max(platform.episodes, item.episode); });
    });
    show.upcoming = show.upcoming.filter(item => !due.includes(item)); changed = true;
  });
  if (changed) persist();
  return changed;
}

function toggleWatchedEpisode(show, episode) {
  if (episode > currentEpisodeCount(show)) return;
  show.watchedEpisodes = show.watchedEpisodes.includes(episode) ? show.watchedEpisodes.filter(item => item !== episode) : [...show.watchedEpisodes, episode].sort((a,b)=>a-b);
  persist(); render();
}

function persist() {
  activeLibrary().shows=shows;
  persistLibraries();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(shows));
}

function dateParts(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatRelease(value) {
  const date = dateParts(value);
  if (!date) return '待定';
  return new Intl.DateTimeFormat('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(date);
}

function calendarDateKey(value) {
  const date=value instanceof Date ? value : dateParts(value);
  if (!date) return '';
  const pad=number=>String(number).padStart(2,'0');
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`;
}

function render() {
  releaseDueEpisodes();
  $('#activeLibraryName').textContent=activeLibrary().name;
  const isBookLibrary=activeLibraryId===BOOK_LIBRARY_ID;
  $('#calendarAdd').hidden=isBookLibrary; $('#calendarNav').hidden=isBookLibrary;
  if (isBookLibrary && $('#calendarPage').classList.contains('active')) showPage('libraryPage');
  $('#librarySummary').textContent = `${shows.length} 条记录 · 数据保存在本机`;
  renderLibrary();
  renderCalendar();
}

function renderLibrary() {
  const isBookLibrary=activeLibraryId===BOOK_LIBRARY_ID;
  const query = $('#searchInput').value.trim().toLowerCase();
  const list = shows.filter(show => {
    const matchesSearch=!query || show.title.toLowerCase().includes(query);
    const matchesPlatform=!filterPlatforms.size || show.platforms.some(platform=>filterPlatforms.has(platform.name));
    const matchesCategory=!filterCategories.size || show.categories.some(category=>filterCategories.has(category));
    const matchesStatus=!filterStatuses.size || filterStatuses.has(show.serializationStatus);
    return matchesSearch && matchesPlatform && matchesCategory && matchesStatus;
  });
  const filterCount=filterPlatforms.size+filterCategories.size+filterStatuses.size;
  $('#openFilters').classList.toggle('active',filterCount>0);
  $('#filterBadge').textContent=filterCount ? String(filterCount) : '';
  $('#libraryGrid').innerHTML = list.length ? list.map(show => {
    const current = currentEpisodeCount(show); const watched = show.watchedEpisodes.filter(episode => episode <= current).length; const next = nextUpcoming(show);
    const platformTags=show.platforms.map(p => `<span class="platform-tag">${escapeHtml(p.name)}${isBookLibrary ? '' : ` ${p.episodes}集`}</span>`).join('');
    const episodeStrip=!isBookLibrary && current ? `<span class="card-episode-strip" aria-label="集数记录">${Array.from({length:current},(_,index)=>{ const episode=index+1; return `<button type="button" class="card-episode ${show.watchedEpisodes.includes(episode)?'watched':''}" data-card-episode="${episode}" data-show-id="${escapeHtml(show.id)}" aria-label="第${episode}集${show.watchedEpisodes.includes(episode)?'已看':'未看'}">${episode}</button>`; }).join('')}</span>` : '';
    return `<article class="show-card ${isBookLibrary?'book-card':''}" data-id="${escapeHtml(show.id)}" role="button" tabindex="0">
      <span class="show-info"><h4>${escapeHtml(show.title)} <span class="serialization-badge ${show.serializationStatus}">${show.serializationStatus==='completed'?'已完结':'连载中'}</span></h4>${show.categories.length ? `<span class="record-categories">${show.categories.map(category=>`<span>${escapeHtml(category)}</span>`).join('')}</span>` : ''}<span class="platforms">${platformTags}</span>
      ${isBookLibrary ? '' : `${episodeStrip}<span class="compact-progress">观看 <b>${watched}/${current}</b></span>${show.serializationStatus==='ongoing' ? `<span class="next-release">${next ? `预上线：${escapeHtml(next.platforms.join(' · '))} · ${escapeHtml(formatRelease(next.time))} · 第 ${next.episode} 集` : '暂无预上线记录'}</span>` : ''}`}</span>${isBookLibrary ? `<button type="button" class="book-read-toggle ${show.read?'read':''}" data-read-id="${escapeHtml(show.id)}">${show.read?'已看':'未看'}</button>` : ''}</article>`;
  }).join('') : shows.length ? '<div class="empty-state"><b>没有符合条件的记录</b><span>请修改搜索内容或筛选条件</span></div>' : '<div class="empty-state"><b>还没有记录</b><span>点击右上角＋添加第一条</span></div>';
  $$('.show-card').forEach(card => {
    card.onclick = () => openDetail(card.dataset.id);
    card.onkeydown = event => { if (event.target === card && (event.key === 'Enter' || event.key === ' ')) openDetail(card.dataset.id); };
  });
  $$('.card-episode').forEach(button=>button.onclick=event=>{ event.stopPropagation(); const show=shows.find(item=>item.id===button.dataset.showId); if (show) toggleWatchedEpisode(show,Number(button.dataset.cardEpisode)); });
  $$('.book-read-toggle').forEach(button=>button.onclick=event=>{ event.stopPropagation(); const show=shows.find(item=>item.id===button.dataset.readId); if (!show) return; show.read=!show.read; persist(); render(); toast(show.read?'已标记为已看':'已标记为未看'); });
}

function renderCalendar() {
  if (activeLibraryId===BOOK_LIBRARY_ID) { $('#calendarWeekStrip').hidden=true; $('#calendarDaySummary').hidden=true; $('#calendarList').innerHTML='<div class="empty-state"><b>书库不记录集数</b><span>请在书库列表直接切换已看或未看</span></div>'; return; }
  $('#calendarWeekStrip').hidden=false; $('#calendarDaySummary').hidden=false;
  const today = new Date();
  today.setHours(0,0,0,0);
  const scheduled = shows.filter(show=>show.serializationStatus==='ongoing').flatMap(show => show.upcoming.map(item => ({show,item}))).filter(entry => dateParts(entry.item.time)).sort((a,b) => new Date(a.item.time) - new Date(b.item.time));
  const week=Array.from({length:14},(_,index)=>{ const date=new Date(today); date.setDate(today.getDate()+index); return date; });
  const weekKeys=week.map(calendarDateKey);
  if (selectedCalendarDate!=='all' && !weekKeys.includes(selectedCalendarDate)) selectedCalendarDate=weekKeys[0];
  const counts=new Map(); scheduled.forEach(entry=>{ const key=calendarDateKey(entry.item.time); counts.set(key,(counts.get(key)||0)+1); });
  const weekdays=['日','一','二','三','四','五','六'];
  $('#calendarWeekStrip').innerHTML=week.map((date,index)=>{ const key=weekKeys[index]; const count=counts.get(key)||0; return `<button type="button" class="day ${key===selectedCalendarDate?'active':''} ${count?'has-events':''}" data-calendar-date="${key}" aria-label="${index===0?'今天':`星期${weekdays[date.getDay()]}`}，${date.getMonth()+1}月${date.getDate()}日，${count}条上线安排"><small>${index===0?'今天':`周${weekdays[date.getDay()]}`}</small><b>${date.getDate()}</b><span class="day-plan-count">${count || ''}</span></button>`; }).join('');
  $$('#calendarWeekStrip [data-calendar-date]').forEach(button=>button.onclick=()=>{ selectedCalendarDate=button.dataset.calendarDate; renderCalendar(); });
  const showingAll=selectedCalendarDate==='all';
  const selectedDate=showingAll ? null : week[weekKeys.indexOf(selectedCalendarDate)];
  const selectedEntries=showingAll ? scheduled : scheduled.filter(entry=>calendarDateKey(entry.item.time)===selectedCalendarDate);
  const selectedLabel=showingAll ? '全部上线计划' : new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',weekday:'short'}).format(selectedDate);
  $('#calendarDaySummary').innerHTML=`<div><b>${!showingAll&&selectedCalendarDate===weekKeys[0]?'今天 · ':''}${selectedLabel}</b><span>${selectedEntries.length} 条安排</span></div><button type="button" class="show-all-plans ${showingAll?'active':''}" id="calendarShowAll">全部计划</button>`;
  $('#calendarShowAll').onclick=()=>{ selectedCalendarDate='all'; renderCalendar(); };
  if (!selectedEntries.length) { $('#calendarList').innerHTML = `<div class="empty-state"><b>${showingAll?'还没有上线计划':'这一天没有上线安排'}</b><span>${scheduled.length ? '点击上方有数字标记的日期查看' : '添加库记录即可添加预计上线时间'}</span></div>`; return; }
  const renderCalendarEntry=({show,item}) => {
      const time = new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(item.time));
      return `<div class="calendar-group"><div class="time">${time}</div><button class="calendar-event" data-id="${escapeHtml(show.id)}" data-upcoming-id="${escapeHtml(item.id)}"><h4>${escapeHtml(show.title)}</h4><p>${escapeHtml(item.platforms.join(' · '))} · 第 ${item.episode} 集</p></button></div>`;
  };
  if (showingAll) {
    const groups=new Map();
    selectedEntries.forEach(entry=>{ const key=calendarDateKey(entry.item.time); if (!groups.has(key)) groups.set(key,[]); groups.get(key).push(entry); });
    $('#calendarList').innerHTML=[...groups.entries()].map(([key,entries])=>{ const date=dateParts(entries[0].item.time); const label=new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',weekday:'short'}).format(date); return `<div class="calendar-date-label">${key===weekKeys[0]?'今天 · ':''}${label}</div>${entries.map(renderCalendarEntry).join('')}`; }).join('');
  } else $('#calendarList').innerHTML=selectedEntries.map(renderCalendarEntry).join('');
  $$('.calendar-event').forEach(card => card.onclick = () => openSchedule(card.dataset.id,card.dataset.upcomingId));
}

function renderFilterChoices() {
  $('#filterPlatformTitle').textContent=activeLibraryId===BOOK_LIBRARY_ID ? '小说平台' : '播放平台';
  const custom=currentCustomOptions();
  const platformOptions=[...new Set([...platformOptionsForActiveLibrary(),...custom.platforms,...shows.flatMap(show=>show.platforms.map(platform=>platform.name))])];
  const categoryOptions=[...new Set([...custom.categories,...shows.flatMap(show=>show.categories)])];
  const renderGroup=(selector,options,selected,type)=>{
    $(selector).innerHTML=options.map(name=>`<button type="button" class="platform-choice ${selected.has(name)?'selected':''}" data-filter-type="${type}" data-filter-value="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join('') || '<span class="picker-empty">还没有可选项</span>';
  };
  renderGroup('#filterPlatformChoices',platformOptions,filterPlatforms,'platform');
  renderGroup('#filterCategoryChoices',categoryOptions,filterCategories,'category');
  $('#filterStatusChoices').innerHTML=[['ongoing','连载中'],['completed','已完结']].map(([value,label])=>`<button type="button" class="platform-choice ${filterStatuses.has(value)?'selected':''}" data-filter-type="status" data-filter-value="${value}">${label}</button>`).join('');
  $$('#filterSheet [data-filter-type]').forEach(button=>button.onclick=()=>{
    const set=button.dataset.filterType === 'platform' ? filterPlatforms : button.dataset.filterType === 'category' ? filterCategories : filterStatuses;
    const value=button.dataset.filterValue; if (set.has(value)) set.delete(value); else set.add(value);
    button.classList.toggle('selected',set.has(value)); renderLibrary();
  });
}

function openFilters() { renderFilterChoices(); openSheet('#filterSheet'); }

function showPage(id) {
  $$('.page').forEach(page => page.classList.toggle('active', page.id === id));
  $$('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.page === id));
  window.scrollTo(0,0);
}

function openSheet(selector) { $('#scrim').classList.add('show'); $(selector).classList.add('show'); }
function closeSheets() { $('#scrim').classList.remove('show'); $$('.sheet').forEach(sheet => sheet.classList.remove('show')); }

function deleteUpcoming(showId,upcomingId) {
  const show = shows.find(item => item.id === showId); const upcoming = show?.upcoming.find(item => item.id === upcomingId);
  if (!show || !upcoming) return;
  if (!confirm(`确定删除《${show.title}》第 ${upcoming.episode} 集的预上线安排吗？`)) return;
  show.upcoming = show.upcoming.filter(item => item.id !== upcomingId);
  persist(); render(); closeSheets(); toast('预上线安排已删除');
}

function openDetail(id) {
  const show = shows.find(item => item.id === id); if (!show) return;
  if (activeLibraryId===BOOK_LIBRARY_ID) {
    $('#detailContent').innerHTML = `<div class="detail-head"><div><h2>${escapeHtml(show.title)}</h2><p>${show.platforms.length} 个小说平台 · ${show.read?'已看':'未看'}</p></div></div>
      <div class="detail-section"><h4>小说平台</h4>${show.platforms.map(p => `<div class="platform-row"><b>${escapeHtml(p.name)}</b></div>`).join('') || '<span class="picker-empty">暂无小说平台</span>'}</div>
      <div class="detail-section"><h4>阅读状态</h4><button type="button" class="book-read-toggle detail-book-status ${show.read?'read':''}" id="detailBookStatus">${show.read?'已看':'未看'}</button></div>
      <div class="detail-actions"><button class="secondary-button" id="editCurrent">编辑</button><button class="detail-delete" id="deleteCurrent">删除</button></div>`;
    $('#detailBookStatus').onclick=()=>{ show.read=!show.read; persist(); render(); openDetail(id); };
    $('#editCurrent').onclick=()=>{ closeSheets(); setTimeout(()=>openEditor(show),160); };
    $('#deleteCurrent').onclick=()=>{ if (confirm(`确定删除《${show.title}》这条记录吗？`)) { shows=shows.filter(item=>item.id!==id); persist(); render(); closeSheets(); toast('已删除'); } };
    openSheet('#detailSheet'); return;
  }
  const current = currentEpisodeCount(show);
  const displayCount = displayEpisodeCount(show);
  $('#detailContent').innerHTML = `<div class="detail-head"><div><h2>${escapeHtml(show.title)}</h2><p>目前 ${current} 集 · ${show.platforms.length} 个平台</p></div></div>
    <div class="detail-section"><h4>各平台上线进度</h4>${show.platforms.map(p => `<div class="platform-row"><b>${escapeHtml(p.name)}</b><span>目前已上线</span><em>${p.episodes} 集</em></div>`).join('')}</div>
    <div class="detail-section"><h4>集数记录</h4><div class="episode-picker detail-episodes">${displayCount ? Array.from({length:displayCount},(_,index) => { const episode=index+1; const locked=episode>current; return `<button type="button" class="episode-dot ${locked ? 'locked' : show.watchedEpisodes.includes(episode) ? 'watched' : ''}" data-detail-episode="${episode}" ${locked?'disabled':''}>${episode}</button>`; }).join('') : '<span class="picker-empty">请先设置平台目前集数</span>'}</div></div>
    ${show.serializationStatus==='ongoing' ? `<div class="detail-section"><h4>预上线</h4>${show.upcoming.length ? [...show.upcoming].sort((a,b)=>new Date(a.time)-new Date(b.time)).map(item => `<div class="platform-row"><b>${escapeHtml(item.platforms.join(' · '))}</b><span>${escapeHtml(formatRelease(item.time))}</span><em>第 ${item.episode} 集</em></div>`).join('') : '<span class="picker-empty">暂无预上线记录</span>'}</div>` : ''}
    <div class="detail-actions"><button class="secondary-button" id="editCurrent">编辑</button><button class="detail-delete" id="deleteCurrent">删除</button></div>`;
  $$('#detailContent [data-detail-episode]:not(:disabled)').forEach(button => button.onclick = () => {
    toggleWatchedEpisode(show,Number(button.dataset.detailEpisode)); openDetail(id);
  });
  $('#editCurrent').onclick = () => { closeSheets(); setTimeout(() => openEditor(show), 160); };
  $('#deleteCurrent').onclick = () => {
    if (confirm(`确定删除《${show.title}》这条记录吗？`)) { shows = shows.filter(item => item.id !== id); persist(); render(); closeSheets(); toast('已删除'); }
  };
  openSheet('#detailSheet');
}

function renderPlatformEditor() {
  const builtInOptions=platformOptionsForActiveLibrary();
  const options=[...new Set([...builtInOptions,...currentCustomOptions().platforms,...Object.keys(editorPlatformCounts)])];
  $('#platformChoices').innerHTML = options.map(name => `<button type="button" class="platform-choice ${Object.hasOwn(editorPlatformCounts,name) ? 'selected' : ''}" data-platform="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join('');
  $$('#platformChoices [data-platform]').forEach(button => button.onclick = () => {
    const name = button.dataset.platform;
    if (Object.hasOwn(editorPlatformCounts,name)) delete editorPlatformCounts[name]; else editorPlatformCounts[name] = 0;
    renderPlatformEditor(); renderWatchedPicker();
  });
  $('#selectedPlatformRows').innerHTML = activeLibraryId===BOOK_LIBRARY_ID ? '' : Object.entries(editorPlatformCounts).map(([name,count]) => `<div class="platform-count-row"><b>${escapeHtml(name)}</b><span>目前集数</span><div class="round-stepper"><button type="button" data-platform-count="${escapeHtml(name)}" data-change="-1">−</button><input type="number" inputmode="numeric" min="0" step="1" required value="${count}" data-platform-input="${escapeHtml(name)}" aria-label="${escapeHtml(name)}目前集数"><button type="button" data-platform-count="${escapeHtml(name)}" data-change="1">＋</button></div></div>`).join('');
  $$('#selectedPlatformRows [data-platform-count]').forEach(button => button.onclick = () => {
    const name = button.dataset.platformCount;
    editorPlatformCounts[name] = Math.max(0, editorPlatformCounts[name] + Number(button.dataset.change));
    renderPlatformEditor(); renderWatchedPicker();
  });
  $$('#selectedPlatformRows [data-platform-input]').forEach(input => input.oninput = () => {
    if (input.value === '') return;
    editorPlatformCounts[input.dataset.platformInput] = Math.max(0,Math.floor(Number(input.value)));
    renderWatchedPicker();
  });
}

function renderCategoryEditor() {
  const options=[...new Set([...currentCustomOptions().categories,...editorCategories])];
  $('#categoryChoices').innerHTML=options.length ? options.map(name=>`<button type="button" class="platform-choice ${editorCategories.has(name)?'selected':''}" data-category="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join('') : '<span class="picker-empty">请先在设置中添加题材</span>';
  $$('#categoryChoices [data-category]').forEach(button=>{
    button.onclick=()=>{ const name=button.dataset.category; if (editorCategories.has(name)) editorCategories.delete(name); else editorCategories.add(name); renderCategoryEditor(); };
  });
}

function renderLibrarySettings() {
  const isBook=activeLibraryId===BOOK_LIBRARY_ID; const custom=currentCustomOptions();
  $('#librarySettingsTitle').textContent=`${isBook?'书库':'剧库'}设置`;
  $('#settingsPlatformTitle').textContent=isBook?'小说平台':'播放平台';
  const renderList=(selector,items,type,empty)=>{
    $(selector).innerHTML=items.length ? items.map(name=>`<div class="settings-option-row"><span>${escapeHtml(name)}</span><button type="button" data-delete-option="${type}" data-option-name="${escapeHtml(name)}" aria-label="删除${escapeHtml(name)}">删除</button></div>`).join('') : `<span class="settings-option-empty">${empty}</span>`;
  };
  const builtInRows=platformOptionsForActiveLibrary().map(name=>`<div class="settings-option-row"><span>${escapeHtml(name)}</span><button type="button" data-delete-option="platform" data-option-name="${escapeHtml(name)}" aria-label="删除${escapeHtml(name)}">删除</button></div>`).join('');
  const customRows=custom.platforms.map(name=>`<div class="settings-option-row"><span>${escapeHtml(name)}</span><button type="button" data-delete-option="platform" data-option-name="${escapeHtml(name)}" aria-label="删除${escapeHtml(name)}">删除</button></div>`).join('');
  $('#settingsPlatformList').innerHTML=builtInRows+customRows;
  renderList('#settingsCategoryList',custom.categories,'category','还没有自定义题材');
  $$('[data-delete-option]').forEach(button=>button.onclick=()=>deleteLibraryOption(button.dataset.deleteOption,button.dataset.optionName));
  $('#settingsPlatformInput').placeholder=isBook?'输入小说平台名称':'输入播放平台名称';
}

function openLibrarySettings() {
  $('#settingsPlatformInput').value=''; $('#settingsCategoryInput').value=''; renderLibrarySettings(); openSheet('#librarySettingsSheet');
}

function addLibraryOption(type) {
  const input=type==='platform' ? $('#settingsPlatformInput') : $('#settingsCategoryInput'); const name=input.value.trim();
  if (!name) { toast(`请输入${type==='platform'?(activeLibraryId===BOOK_LIBRARY_ID?'小说平台':'播放平台'):'题材'}名称`); input.focus(); return; }
  const custom=currentCustomOptions(); const list=type==='platform'?custom.platforms:custom.categories;
  const builtIns=type==='platform'?defaultPlatformOptionsForLibrary():[];
  if (type==='platform' && builtIns.includes(name) && custom.removedPlatforms.includes(name)) { custom.removedPlatforms=custom.removedPlatforms.filter(item=>item!==name); persistOptionLists(); input.value=''; renderLibrarySettings(); toast('默认平台已恢复'); return; }
  if (list.includes(name) || builtIns.includes(name)) { toast('这个选项已经存在'); input.focus(); return; }
  list.push(name); persistOptionLists(); input.value=''; renderLibrarySettings(); toast('自定义选项已添加');
}

function deleteLibraryOption(type,name) {
  const inUse=type==='platform' ? shows.some(show=>show.platforms.some(platform=>platform.name===name)) : shows.some(show=>show.categories.includes(name));
  if (inUse) { toast(`“${name}”正在被已有记录使用，不能删除`); return; }
  if (!confirm(`确定从可选项中删除“${name}”吗？已保存的记录不会改变。`)) return;
  const custom=currentCustomOptions(); const key=type==='platform'?'platforms':'categories';
  if (type==='platform' && defaultPlatformOptionsForLibrary().includes(name)) custom.removedPlatforms=[...new Set([...custom.removedPlatforms,name])];
  else custom[key]=custom[key].filter(item=>item!==name);
  persistOptionLists(); renderLibrarySettings(); toast('自定义选项已删除');
}

function renderWatchedPicker() {
  $('#watchedEpisodePicker').classList.toggle('book-status-picker',activeLibraryId===BOOK_LIBRARY_ID);
  if (activeLibraryId===BOOK_LIBRARY_ID) {
    $('#watchedEpisodePicker').innerHTML=`<button type="button" class="status-choice ${!editorBookRead?'selected':''}" data-book-read="false">未看</button><button type="button" class="status-choice ${editorBookRead?'selected':''}" data-book-read="true">已看</button>`;
    $$('#watchedEpisodePicker [data-book-read]').forEach(button=>button.onclick=()=>{ editorBookRead=button.dataset.bookRead==='true'; renderWatchedPicker(); });
    return;
  }
  const current = Math.max(0,...Object.values(editorPlatformCounts));
  editorWatchedEpisodes = new Set([...editorWatchedEpisodes].filter(episode => episode <= current));
  $('#watchedEpisodePicker').innerHTML = current ? Array.from({length:current},(_,index) => { const episode=index+1; return `<button type="button" class="episode-dot ${editorWatchedEpisodes.has(episode) ? 'watched' : ''}" data-episode="${episode}">${episode}</button>`; }).join('') : '<span class="picker-empty">选择平台并设置目前集数后，这里会显示集数</span>';
  $$('#watchedEpisodePicker [data-episode]').forEach(button => button.onclick = () => {
    const episode=Number(button.dataset.episode);
    if (editorWatchedEpisodes.has(episode)) editorWatchedEpisodes.delete(episode); else editorWatchedEpisodes.add(episode);
    renderWatchedPicker();
  });
}

function toInputDate(value) {
  const date = dateParts(value); if (!date) return '';
  const pad = number => String(number).padStart(2,'0');
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function renderSerializationChoices() {
  $$('#serializationChoices [data-serialization-status]').forEach(button => {
    const selected=button.dataset.serializationStatus===editorSerializationStatus;
    button.classList.toggle('selected',selected);
    button.setAttribute('aria-pressed',String(selected));
    button.onclick=()=>{ editorSerializationStatus=button.dataset.serializationStatus; renderSerializationChoices(); };
  });
}

function openEditor(show = null) {
  const form = $('#editorForm'); form.reset();
  const isBookLibrary=activeLibraryId===BOOK_LIBRARY_ID;
  $('#recordTitleLabel').textContent=isBookLibrary ? '书名' : '剧名';
  $('#recordTitleInput').placeholder=isBookLibrary ? '输入书名' : '输入剧名';
  $('#editorPlatformTitle').textContent=isBookLibrary ? '小说平台（可多选）' : '播放平台（可多选）';
  $('#editorPlatformHint').textContent='在设置中管理选项';
  $('#watchedFieldTitle').textContent=isBookLibrary ? '阅读状态' : '已看';
  $('#watchedFieldHint').textContent=isBookLibrary ? '选择已看或未看' : '点击集数切换观看状态';
  $('#editorTitle').textContent = show ? '编辑记录' : '添加记录';
  form.elements.id.value = show?.id ?? ''; form.elements.title.value = show?.title ?? '';
  editorPlatformCounts = Object.fromEntries((show?.platforms || []).map(platform => [platform.name,platform.episodes]));
  editorWatchedEpisodes = new Set(show?.watchedEpisodes || []);
  editorCategories = new Set(show?.categories || []);
  editorBookRead = Boolean(show?.read);
  editorSerializationStatus=show?.serializationStatus || (isBookLibrary ? 'completed' : 'ongoing');
  renderSerializationChoices(); renderPlatformEditor(); renderCategoryEditor(); renderWatchedPicker();
  openSheet('#editorSheet');
}

$('#editorForm').onsubmit = event => {
  event.preventDefault(); const form = event.currentTarget;
  if (!Object.keys(editorPlatformCounts).length) { toast('请至少选择一个播放平台'); return; }
  const id = form.elements.id.value || makeId();
  const existing = shows.find(show => show.id === id);
  const selectedPlatforms = Object.keys(editorPlatformCounts);
  const isBookLibrary=activeLibraryId===BOOK_LIBRARY_ID;
  const upcoming = isBookLibrary ? [] : (existing?.upcoming || []).map(item => ({...item,platforms:item.platforms.filter(name=>selectedPlatforms.includes(name))})).filter(item=>item.platforms.length);
  const next = normalizeShow({id,title:form.elements.title.value.trim(),platforms:Object.entries(editorPlatformCounts).map(([name,episodes])=>({name,episodes:isBookLibrary?0:episodes})),categories:[...editorCategories],watchedEpisodes:isBookLibrary?[]:[...editorWatchedEpisodes],upcoming,read:isBookLibrary&&editorBookRead,serializationStatus:editorSerializationStatus});
  const index = shows.findIndex(show => show.id === id); if (index < 0) shows.unshift(next); else shows[index] = next;
  persist(); render(); closeSheets(); toast('已保存');
};

function renderSchedulePlatforms(selectedNames = null) {
  const show = shows.find(item => item.id === $('#scheduleShow').value);
  $('#schedulePlatformChoices').innerHTML = (show?.platforms || []).map(platform => { const selected=!selectedNames || selectedNames.includes(platform.name); return `<button type="button" class="platform-choice schedule-platform-choice ${selected?'selected':''}" data-schedule-platform="${escapeHtml(platform.name)}" aria-pressed="${selected}"><span>${escapeHtml(platform.name)}</span><small>${platform.episodes}集</small></button>`; }).join('');
  $$('#schedulePlatformChoices [data-schedule-platform]').forEach(button => button.onclick = () => {
    const selected = button.classList.toggle('selected'); button.setAttribute('aria-pressed',String(selected));
    updateScheduleEpisode();
  });
  updateScheduleEpisode();
}

function updateScheduleEpisode() {
  const show = shows.find(item => item.id === $('#scheduleShow').value);
  if (show) {
    const input = $('#scheduleForm').elements.episode;
    const selectedNames = $$('#schedulePlatformChoices .selected').map(button=>button.dataset.schedulePlatform);
    const selectedCounts = show.platforms.filter(platform=>selectedNames.includes(platform.name)).map(platform=>platform.episodes);
    const minimum = selectedCounts.length ? Math.max(...selectedCounts) + 1 : 1;
    input.min = minimum;
    input.value = minimum;
  }
}

function openSchedule(showId = null,upcomingId = null) {
  if (activeLibraryId===BOOK_LIBRARY_ID) { toast('书库只记录已看和未看，不使用集数'); return; }
  const ongoingShows=shows.filter(show=>show.serializationStatus==='ongoing');
  if (!ongoingShows.length) { toast('请先添加一条连载中的剧库记录'); showPage('libraryPage'); return; }
  const form = $('#scheduleForm'); form.reset();
  $('#scheduleShow').innerHTML = ongoingShows.map(show => `<option value="${escapeHtml(show.id)}">${escapeHtml(show.title)}</option>`).join('');
  const sourceShow = ongoingShows.find(show => show.id === showId);
  const upcoming = sourceShow?.upcoming.find(item => item.id === upcomingId);
  form.elements.upcomingId.value = upcoming?.id || '';
  form.elements.originalShowId.value = sourceShow?.id || '';
  if (sourceShow) form.elements.showId.value = sourceShow.id;
  $('#scheduleTitle').textContent = upcoming ? '编辑上线安排' : '添加上线安排';
  $('#scheduleSubmit').textContent = upcoming ? '保存修改' : '添加到日历';
  $('#scheduleDelete').hidden = !upcoming;
  renderSchedulePlatforms(upcoming?.platforms || null);
  if (upcoming) { form.elements.episode.value=upcoming.episode; form.elements.time.value=toInputDate(upcoming.time); }
  openSheet('#scheduleSheet');
}

$('#scheduleShow').onchange = () => renderSchedulePlatforms();
$('#scheduleDelete').onclick = () => {
  const form=$('#scheduleForm'); deleteUpcoming(form.elements.originalShowId.value,form.elements.upcomingId.value);
};
$('#scheduleForm').onsubmit = event => {
  event.preventDefault(); const form=event.currentTarget; const show=shows.find(item=>item.id===form.elements.showId.value);
  if (!show) { toast('找不到这条剧库记录'); return; }
  if (show.serializationStatus!=='ongoing') { toast('只有连载中的记录可以添加上线安排'); return; }
  const platforms=$$('#schedulePlatformChoices .selected').map(button=>button.dataset.schedulePlatform); const episode=Math.max(1,Number(form.elements.episode.value));
  if (!platforms.length) { toast('请至少选择一个播放平台'); return; }
  const time=form.elements.time.value ? new Date(form.elements.time.value).toISOString() : null;
  if (!time) { toast('请选择上线时间'); return; }
  const alreadyOnline = show.platforms.filter(platform=>platforms.includes(platform.name) && platform.episodes >= episode);
  if (alreadyOnline.length) { toast(`${alreadyOnline.map(platform=>platform.name).join('、')} 已上线第 ${episode} 集`); return; }
  const upcomingId=form.elements.upcomingId.value; const originalShow=shows.find(item=>item.id===form.elements.originalShowId.value);
  if (upcomingId && originalShow) originalShow.upcoming=originalShow.upcoming.filter(item=>item.id!==upcomingId);
  const platformKey=[...platforms].sort().join('|');
  show.upcoming = show.upcoming.filter(item => !(item.episode === episode && [...item.platforms].sort().join('|') === platformKey));
  show.upcoming.push({id:upcomingId || makeId(),platforms,episode,time});
  persist(); render(); closeSheets(); toast(upcomingId ? '上线安排已更新' : '已添加到上线日历');
};

function renderExportSelection() {
  const selectedKeys = new Set($$('#exportRecordList .export-record input:checked').map(input => input.value));
  $('#exportRecordList').innerHTML = libraries.map(library => `<section class="export-library-group"><label class="export-library-header"><input type="checkbox" data-export-library="${escapeHtml(library.id)}" checked><span><b>${escapeHtml(library.name)}</b><small>${library.shows.length} 条记录</small></span></label><div>${library.shows.length ? library.shows.map(show => { const key=`${library.id}|${show.id}`; return `<label class="export-record"><input type="checkbox" data-library-id="${escapeHtml(library.id)}" value="${escapeHtml(key)}" ${selectedKeys.size === 0 || selectedKeys.has(key) ? 'checked' : ''}><span><b>${escapeHtml(show.title)}</b><small>${escapeHtml(show.platforms.map(platform => platform.name).join(' · ') || '暂无平台')}</small></span></label>`; }).join('') : '<span class="export-library-empty">暂无记录</span>'}</div></section>`).join('');
  updateExportSelection();
  $$('#exportRecordList .export-record input').forEach(input => input.onchange = updateExportSelection);
  $$('#exportRecordList [data-export-library]').forEach(input => input.onchange = () => { $$(`#exportRecordList .export-record input[data-library-id="${input.dataset.exportLibrary}"]`).forEach(record=>{ record.checked=input.checked; }); updateExportSelection(); });
}

function updateExportSelection() {
  const inputs = $$('#exportRecordList .export-record input');
  const selected = inputs.filter(input => input.checked).length;
  $('#exportCount').textContent = `已选择 ${selected}/${inputs.length} 条`;
  $('#toggleExportAll').textContent = selected === inputs.length ? '取消全选' : '全选';
  $$('#exportRecordList [data-export-library]').forEach(group=>{ const records=$$(`#exportRecordList .export-record input[data-library-id="${group.dataset.exportLibrary}"]`); group.checked=records.length>0 && records.every(input=>input.checked); group.indeterminate=records.some(input=>input.checked) && !records.every(input=>input.checked); });
}

function openExportSelection(kind) {
  if (!libraries.some(library=>library.shows.length)) { toast('还没有可以导出的记录'); return; }
  exportKind = kind;
  $('#exportTitle').textContent = kind === 'shared' ? '选择分享记录' : '选择备份记录';
  $('#exportSubtitle').textContent = kind === 'shared' ? '可按剧库、书库选择；不包含个人观看进度' : '可跨剧库、书库选择记录，并包含排播信息';
  $('#exportRecordList').innerHTML = '';
  renderExportSelection();
  openSheet('#exportSheet');
}

async function exportData(kind, selectedKeys) {
  const selectedShows=libraries.flatMap(library=>library.shows.filter(show=>selectedKeys.includes(`${library.id}|${show.id}`)).map(show=>({library,show})));
  if (!selectedShows.length) { toast('请至少选择一条记录'); return; }
  const payload = {format:'epishelf',version:3,exportedAt:new Date().toISOString(),kind,shows:selectedShows.map(({library,show}) => ({...show,libraryId:library.id,libraryName:library.name,watchedEpisodes:kind === 'shared' ? undefined : show.watchedEpisodes,upcoming:show.upcoming.map(item => ({...item,platforms:[...item.platforms]}))}))};
  const now = new Date(); const pad = number => String(number).padStart(2,'0');
  const filename = `${now.getFullYear()}${pad(now.getMonth()+1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.tvtrack`;
  const file = new File([JSON.stringify(payload,null,2)],filename,{type:'application/json'});
  if (navigator.canShare?.({files:[file]})) {
    try { await navigator.share({title:'Epishelf',text:kind === 'shared' ? '我的 Epishelf 追剧清单' : 'Epishelf 完整备份',files:[file]}); return; } catch (error) { if (error.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file); const link = document.createElement('a'); link.href = url; link.download = filename; link.click(); setTimeout(()=>URL.revokeObjectURL(url),1000); toast('文件已导出');
}

function readImportFile(file) {
  return new Promise((resolve,reject) => { const reader=new FileReader(); reader.onload=()=>resolve(String(reader.result || '')); reader.onerror=()=>reject(reader.error); reader.readAsText(file); });
}

function parseImportData(text) {
  let source=String(text || '').replace(/^\uFEFF/,'').trim();
  let data=JSON.parse(source);
  if (typeof data === 'string') data=JSON.parse(data.replace(/^\uFEFF/,'').trim());
  if (Array.isArray(data)) return {format:'epishelf',version:1,kind:'backup',shows:data};
  if (!data || typeof data !== 'object' || !Array.isArray(data.shows)) throw new Error('invalid payload');
  const format=String(data.format || 'epishelf').toLowerCase();
  if (!['epishelf','tvtrack'].includes(format)) throw new Error('invalid format');
  if (!data.shows.every(show => show && typeof show === 'object' && !Array.isArray(show))) throw new Error('invalid shows');
  return {...data,format,kind:data.kind === 'shared' ? 'shared' : 'backup'};
}

function updateImportSelection() {
  const inputs=$$('#importRecordList input');
  const selected=inputs.filter(input=>input.checked).length;
  $('#importCount').textContent=`已选择 ${selected}/${inputs.length} 条`;
  $('#toggleImportAll').textContent=selected === inputs.length ? '取消全选' : '全选';
}

function importLibraryId(source) {
  if (source.libraryId===BOOK_LIBRARY_ID || /书/.test(String(source.libraryName || ''))) return BOOK_LIBRARY_ID;
  if (source.libraryId===TV_LIBRARY_ID || /剧/.test(String(source.libraryName || ''))) return TV_LIBRARY_ID;
  const platforms=Array.isArray(source.platforms) ? source.platforms.map(platform=>String(platform?.name || '')) : [];
  return platforms.some(name=>BOOK_PLATFORM_OPTIONS.includes(name)) ? BOOK_LIBRARY_ID : TV_LIBRARY_ID;
}

function openImportSelection(data) {
  pendingImportData={...data,shows:data.shows.map(source=>{ const libraryId=importLibraryId(source); return {show:normalizeForLibrary(normalizeShow(source),libraryId,source),libraryId}; })};
  if (!pendingImportData.shows.length) { pendingImportData=null; toast('这个清单中没有记录'); return; }
  $('#importSubtitle').textContent=`记录会自动匹配到剧库或书库，并连同上线日历一起导入`;
  $('#importRecordList').innerHTML=pendingImportData.shows.map(({show,libraryId},index)=>`<label class="export-record"><input type="checkbox" value="${index}" checked><span><b>${escapeHtml(show.title)} <em class="import-library-badge">${libraryId===BOOK_LIBRARY_ID?'书库':'剧库'}</em></b><small>${escapeHtml(show.platforms.map(platform=>platform.name).join(' · ') || '暂无平台')} · ${show.upcoming.length} 条上线安排</small></span></label>`).join('');
  $$('#importRecordList input').forEach(input=>input.onchange=updateImportSelection);
  updateImportSelection(); openSheet('#importSheet');
}

function importSelectedRecords() {
  if (!pendingImportData) return;
  const selected=$$('#importRecordList input:checked').map(input=>pendingImportData.shows[Number(input.value)]).filter(Boolean);
  if (!selected.length) { toast('请至少选择一条记录'); return; }
  selected.forEach(({show:incoming,libraryId}) => {
    const target=libraries.find(library=>library.id===libraryId);
    const index=target.shows.findIndex(old=>old.id===incoming.id || old.title===incoming.title);
    if (index < 0) target.shows.push(incoming);
    else target.shows[index]={...target.shows[index],...incoming,watchedEpisodes:pendingImportData.kind === 'shared' ? target.shows[index].watchedEpisodes : incoming.watchedEpisodes};
  });
  selected.forEach(item=>rememberCustomOptionsFromShows([item.show],item.libraryId));
  const count=selected.length; pendingImportData=null; persistLibraries(); shows=activeLibrary().shows; localStorage.setItem(STORAGE_KEY,JSON.stringify(shows)); render(); closeSheets(); toast(`已自动匹配并导入 ${count} 条记录`);
}

$('#importFile').onchange = async event => {
  const file = event.target.files[0]; if (!file) return;
  try {
    const data = parseImportData(await readImportFile(file));
    openImportSelection(data);
  } catch (_) { toast('无法识别这个清单文件'); }
  event.target.value = '';
};

window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); deferredInstallPrompt = event; $('#installHint').textContent = '点击安装到这台设备'; });
$('#installApp').onclick = async () => {
  if (deferredInstallPrompt) { deferredInstallPrompt.prompt(); await deferredInstallPrompt.userChoice; deferredInstallPrompt = null; return; }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  toast(ios ? '请点 Safari 的分享按钮，再选“添加到主屏幕”' : '请使用浏览器菜单中的“安装应用”或“添加到主屏幕”');
};

function toast(message) { const node = $('#toast'); node.textContent = message; node.classList.add('show'); clearTimeout(toast.timer); toast.timer = setTimeout(()=>node.classList.remove('show'),2800); }

$$('.nav-item').forEach(item => item.onclick = () => showPage(item.dataset.page));
$('#scrim').onclick = closeSheets; $$('[data-close]').forEach(button => button.onclick = closeSheets);
$('#libraryAdd').onclick = () => openEditor(); $('#calendarAdd').onclick = () => openSchedule();
$('#librarySettings').onclick = openLibrarySettings;
$('#addSettingsPlatform').onclick = () => addLibraryOption('platform');
$('#addSettingsCategory').onclick = () => addLibraryOption('category');
$('#settingsPlatformInput').onkeydown = event => { if (event.key==='Enter') { event.preventDefault(); addLibraryOption('platform'); } };
$('#settingsCategoryInput').onkeydown = event => { if (event.key==='Enter') { event.preventDefault(); addLibraryOption('category'); } };
$('#openLibraryManager').onclick = () => { renderLibraryManager(); openSheet('#libraryManagerSheet'); };
$('#searchInput').oninput = renderLibrary; $('#exportShared').onclick = () => openExportSelection('shared'); $('#exportBackup').onclick = () => openExportSelection('backup');
$('#openFilters').onclick = openFilters;
$('#clearFilters').onclick = () => { filterPlatforms.clear(); filterCategories.clear(); filterStatuses.clear(); renderFilterChoices(); renderLibrary(); };
$('#applyFilters').onclick = closeSheets;
$('#toggleExportAll').onclick = () => { const inputs=$$('#exportRecordList .export-record input'); const selectAll=inputs.some(input=>!input.checked); inputs.forEach(input=>{ input.checked=selectAll; }); updateExportSelection(); };
$('#confirmExport').onclick = async () => { const selectedKeys=$$('#exportRecordList .export-record input:checked').map(input=>input.value); if (!selectedKeys.length) { toast('请至少选择一条记录'); return; } closeSheets(); await exportData(exportKind,selectedKeys); };
$('#toggleImportAll').onclick = () => { const inputs=$$('#importRecordList input'); const selectAll=inputs.some(input=>!input.checked); inputs.forEach(input=>{ input.checked=selectAll; }); updateImportSelection(); };
$('#confirmImport').onclick = importSelectedRecords;
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeSheets(); });

let lastHeadingTouchEnd = 0;
let lastEditorTouchEnd = 0;
let lastEditorTouchTarget = null;
document.addEventListener('touchend', event => {
  if (event.target.closest?.('#editorSheet')) {
    const now=Date.now();
    if (event.target===lastEditorTouchTarget && now-lastEditorTouchEnd<350) event.preventDefault();
    lastEditorTouchTarget=event.target; lastEditorTouchEnd=now;
    return;
  }
  if (!event.target.closest?.('.page-heading,.empty-state') || event.target.closest('button,input,select,textarea,a')) return;
  const now = Date.now();
  if (now - lastHeadingTouchEnd < 350) event.preventDefault();
  lastHeadingTouchEnd = now;
}, {passive:false});

if ('serviceWorker' in navigator) {
  let refreshingForUpdate = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshingForUpdate) return;
    refreshingForUpdate = true;
    window.location.reload();
  });
  window.addEventListener('load', async () => {
    try {
      const registration = await navigator.serviceWorker.register('./service-worker.js');
      await registration.update();
    } catch (_) {}
  });
}
render();
setInterval(() => { if (releaseDueEpisodes()) render(); }, 30000);
