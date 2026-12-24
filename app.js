const STORAGE_KEY = 'epishelf-shows-v1';
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
const makeId = () => crypto.randomUUID?.() ?? `show-${Date.now()}-${Math.random().toString(16).slice(2)}`;
const SAMPLE_IDS = new Set(['sample-1', 'sample-2', 'sample-3']);
const PLATFORM_OPTIONS = ['CLIFF', 'Novela Play', 'Hitwo', 'Youtube'];

let shows = loadShows();
let deferredInstallPrompt = null;
let editorPlatformCounts = {};
let editorWatchedEpisodes = new Set();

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
    platforms, watchedEpisodes, upcoming
  };
}

function currentEpisodeCount(show) { return Math.max(0, ...show.platforms.map(platform => platform.episodes)); }
function nextUpcoming(show) { return [...show.upcoming].filter(item => dateParts(item.time)).sort((a,b) => new Date(a.time) - new Date(b.time))[0] || null; }
function displayEpisodeCount(show) { return Math.max(currentEpisodeCount(show), 0, ...show.upcoming.map(item => item.episode)); }

function releaseDueEpisodes() {
  const now = Date.now(); let changed = false;
  shows.forEach(show => {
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

function render() {
  releaseDueEpisodes();
  $('#librarySummary').textContent = `${shows.length} 条记录 · 数据保存在本机`;
  renderLibrary();
  renderCalendar();
}

function renderLibrary() {
  const query = $('#searchInput').value.trim().toLowerCase();
  const list = shows.filter(show => !query || show.title.toLowerCase().includes(query));
  $('#libraryGrid').innerHTML = list.length ? list.map(show => {
    const current = currentEpisodeCount(show);
    const watched = show.watchedEpisodes.filter(episode => episode <= current).length;
    const next = nextUpcoming(show);
    return `<article class="show-card" data-id="${escapeHtml(show.id)}" role="button" tabindex="0">
      <span class="poster">${escapeHtml(show.title.slice(0,2))}</span>
      <span class="show-info"><h4>${escapeHtml(show.title)}</h4><span class="platforms">${show.platforms.map(p => `<span class="platform-tag">${escapeHtml(p.name)} ${p.episodes}集</span>`).join('')}</span>
      <span class="compact-progress">观看 <b>${watched}/${current}</b></span>
      <span class="next-release">${next ? `预上线：${escapeHtml(next.platforms.join(' · '))} · ${escapeHtml(formatRelease(next.time))} · 第 ${next.episode} 集` : '暂无预上线记录'}</span></span></article>`;
  }).join('') : '<div class="empty-state"><b>还没有记录</b><span>点击右上角＋添加第一条</span></div>';
  $$('.show-card').forEach(card => {
    card.onclick = () => openDetail(card.dataset.id);
    card.onkeydown = event => { if (event.target === card && (event.key === 'Enter' || event.key === ' ')) openDetail(card.dataset.id); };
  });
}

function renderCalendar() {
  const today = new Date();
  const scheduled = shows.flatMap(show => show.upcoming.map(item => ({show,item}))).filter(entry => dateParts(entry.item.time)).sort((a,b) => new Date(a.item.time) - new Date(b.item.time));
  if (!scheduled.length) { $('#calendarList').innerHTML = '<div class="empty-state"><b>还没有排播记录</b><span>添加库记录即可添加预计上线时间</span></div>'; return; }
  const groups = new Map();
  scheduled.forEach(entry => {
    const date = new Date(entry.item.time); const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    if (!groups.has(key)) groups.set(key, {date, entries:[]}); groups.get(key).entries.push(entry);
  });
  $('#calendarList').innerHTML = [...groups.values()].map(group => {
    const isToday = group.date.toDateString() === today.toDateString();
    const label = `${isToday ? '今天 · ' : ''}${new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',weekday:'short'}).format(group.date)}`;
    return `<div class="calendar-date-label">${label}</div>${group.entries.map(({show,item}) => {
      const time = new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(item.time));
      return `<div class="calendar-group"><div class="time">${time}</div><button class="calendar-event" data-id="${escapeHtml(show.id)}" data-upcoming-id="${escapeHtml(item.id)}"><h4>${escapeHtml(show.title)}</h4><p>${escapeHtml(item.platforms.join(' · '))} · 第 ${item.episode} 集</p></button></div>`;
    }).join('')}`;
  }).join('');
  $$('.calendar-event').forEach(card => card.onclick = () => openSchedule(card.dataset.id,card.dataset.upcomingId));
}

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
  const current = currentEpisodeCount(show);
  const displayCount = displayEpisodeCount(show);
  $('#detailContent').innerHTML = `<div class="detail-head"><span class="poster">${escapeHtml(show.title.slice(0,2))}</span><div><h2>${escapeHtml(show.title)}</h2><p>目前 ${current} 集 · ${show.platforms.length} 个平台</p></div></div>
    <div class="detail-section"><h4>各平台上线进度</h4>${show.platforms.map(p => `<div class="platform-row"><b>${escapeHtml(p.name)}</b><span>目前已上线</span><em>${p.episodes} 集</em></div>`).join('')}</div>
    <div class="detail-section"><h4>集数记录</h4><div class="episode-picker detail-episodes">${displayCount ? Array.from({length:displayCount},(_,index) => { const episode=index+1; const locked=episode>current; return `<button type="button" class="episode-dot ${locked ? 'locked' : show.watchedEpisodes.includes(episode) ? 'watched' : ''}" data-detail-episode="${episode}" ${locked?'disabled':''}>${episode}</button>`; }).join('') : '<span class="picker-empty">请先设置平台目前集数</span>'}</div></div>
    <div class="detail-section"><h4>预上线</h4>${show.upcoming.length ? [...show.upcoming].sort((a,b)=>new Date(a.time)-new Date(b.time)).map(item => `<div class="platform-row"><b>${escapeHtml(item.platforms.join(' · '))}</b><span>${escapeHtml(formatRelease(item.time))}</span><em>第 ${item.episode} 集</em></div>`).join('') : '<span class="picker-empty">暂无预上线记录</span>'}</div>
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
  $('#platformChoices').innerHTML = PLATFORM_OPTIONS.map(name => `<button type="button" class="platform-choice ${Object.hasOwn(editorPlatformCounts,name) ? 'selected' : ''}" data-platform="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join('') + '<button type="button" class="platform-choice custom-platform-button" id="showCustomPlatform">＋ 自定义平台</button>';
  $$('#platformChoices [data-platform]').forEach(button => button.onclick = () => {
    const name = button.dataset.platform;
    if (Object.hasOwn(editorPlatformCounts,name)) delete editorPlatformCounts[name]; else editorPlatformCounts[name] = 0;
    renderPlatformEditor(); renderWatchedPicker();
  });
  $('#showCustomPlatform').onclick = () => { $('#customPlatformEntry').hidden = false; $('#customPlatformName').focus(); };
  $('#selectedPlatformRows').innerHTML = Object.entries(editorPlatformCounts).map(([name,count]) => `<div class="platform-count-row"><b>${escapeHtml(name)}</b><span>目前集数</span><div class="round-stepper"><button type="button" data-platform-count="${escapeHtml(name)}" data-change="-1">−</button><input type="number" inputmode="numeric" min="0" step="1" required value="${count}" data-platform-input="${escapeHtml(name)}" aria-label="${escapeHtml(name)}目前集数"><button type="button" data-platform-count="${escapeHtml(name)}" data-change="1">＋</button></div>${PLATFORM_OPTIONS.includes(name) ? '' : `<button type="button" class="remove-custom-platform" data-remove-platform="${escapeHtml(name)}" aria-label="移除${escapeHtml(name)}">×</button>`}</div>`).join('');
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
  $$('#selectedPlatformRows [data-remove-platform]').forEach(button => button.onclick = () => {
    delete editorPlatformCounts[button.dataset.removePlatform]; renderPlatformEditor(); renderWatchedPicker();
  });
}

function addCustomPlatform() {
  const input = $('#customPlatformName'); const name = input.value.trim();
  if (!name) { toast('请输入平台名称'); input.focus(); return; }
  if (Object.hasOwn(editorPlatformCounts,name)) { toast('这个平台已经添加'); input.focus(); return; }
  editorPlatformCounts[name] = 0; input.value = ''; $('#customPlatformEntry').hidden = true;
  renderPlatformEditor(); renderWatchedPicker();
}

function renderWatchedPicker() {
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

function openEditor(show = null) {
  const form = $('#editorForm'); form.reset();
  $('#editorTitle').textContent = show ? '编辑记录' : '添加记录';
  form.elements.id.value = show?.id ?? ''; form.elements.title.value = show?.title ?? '';
  editorPlatformCounts = Object.fromEntries((show?.platforms || []).map(platform => [platform.name,platform.episodes]));
  editorWatchedEpisodes = new Set(show?.watchedEpisodes || []);
  $('#customPlatformEntry').hidden = true; $('#customPlatformName').value = '';
  renderPlatformEditor(); renderWatchedPicker();
  openSheet('#editorSheet');
}

$('#editorForm').onsubmit = event => {
  event.preventDefault(); const form = event.currentTarget;
  if (!Object.keys(editorPlatformCounts).length) { toast('请至少选择一个播放平台'); return; }
  const id = form.elements.id.value || makeId();
  const existing = shows.find(show => show.id === id);
  const selectedPlatforms = Object.keys(editorPlatformCounts);
  const upcoming = (existing?.upcoming || []).map(item => ({...item,platforms:item.platforms.filter(name=>selectedPlatforms.includes(name))})).filter(item=>item.platforms.length);
  const next = normalizeShow({id,title:form.elements.title.value.trim(),platforms:Object.entries(editorPlatformCounts).map(([name,episodes])=>({name,episodes})),watchedEpisodes:[...editorWatchedEpisodes],upcoming});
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
  if (!shows.length) { toast('请先在剧库添加一条记录'); showPage('libraryPage'); return; }
  const form = $('#scheduleForm'); form.reset();
  $('#scheduleShow').innerHTML = shows.map(show => `<option value="${escapeHtml(show.id)}">${escapeHtml(show.title)}</option>`).join('');
  const sourceShow = shows.find(show => show.id === showId);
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
$('#addCustomPlatform').onclick = addCustomPlatform;
$('#customPlatformName').onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); addCustomPlatform(); } };
$('#scheduleDelete').onclick = () => {
  const form=$('#scheduleForm'); deleteUpcoming(form.elements.originalShowId.value,form.elements.upcomingId.value);
};
$('#scheduleForm').onsubmit = event => {
  event.preventDefault(); const form=event.currentTarget; const show=shows.find(item=>item.id===form.elements.showId.value);
  if (!show) { toast('找不到这条剧库记录'); return; }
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

async function exportData(kind) {
  const payload = {format:'epishelf',version:2,exportedAt:new Date().toISOString(),kind,shows:shows.map(show => kind === 'shared' ? {...show,watchedEpisodes:undefined} : show)};
  const filename = kind === 'shared' ? 'Epishelf共享清单.tvtrack' : 'Epishelf完整备份.tvtrack';
  const file = new File([JSON.stringify(payload,null,2)],filename,{type:'application/json'});
  if (navigator.canShare?.({files:[file]})) {
    try { await navigator.share({title:'Epishelf',text:kind === 'shared' ? '我的 Epishelf 追剧清单' : 'Epishelf 完整备份',files:[file]}); return; } catch (error) { if (error.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file); const link = document.createElement('a'); link.href = url; link.download = filename; link.click(); setTimeout(()=>URL.revokeObjectURL(url),1000); toast('文件已导出');
}

$('#importFile').onchange = async event => {
  const file = event.target.files[0]; if (!file) return;
  try {
    const data = JSON.parse(await file.text()); if (!['epishelf','tvtrack'].includes(data.format) || !Array.isArray(data.shows)) throw new Error();
    data.shows.map(normalizeShow).forEach(incoming => { const index = shows.findIndex(old => old.id === incoming.id || old.title === incoming.title); if (index < 0) shows.push(incoming); else shows[index] = {...shows[index],...incoming,watchedEpisodes:data.kind === 'shared' ? shows[index].watchedEpisodes : incoming.watchedEpisodes}; });
    persist(); render(); toast(`已合并 ${data.shows.length} 条记录`);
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
$('#searchInput').oninput = renderLibrary; $('#exportShared').onclick = () => exportData('shared'); $('#exportBackup').onclick = () => exportData('backup');
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeSheets(); });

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
