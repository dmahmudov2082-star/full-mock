let sectionItems = [];
let answerMap = {};
let index = 0;
let timer = null;
let seconds = 0;
let started = false;
let questionFlowStarted = false;
let finished = false;
let questionStartedAt = null;
let questionFlowStartedAt = null;
let questionTimes = [];
let rubricScores = {};
let mediaRecorder = null;
let activeAudioStream = null;
let recordingChunks = [];
let recordings = {};
const $ = (id) => document.getElementById(id);
const durations = { Listening: 30, Reading: 60, Writing: 60, Speaking: 14 };
const historyKey = 'rejapov-ielts-mock-attempts-v1';
const normalise = (value) => String(value ?? '').trim().toLowerCase().replace(/[’‘']/g, "'").replace(/\s+/g, ' ').replace(/[£.,!?;:]$/g, '');
function timeText(value) { return `${String(Math.floor(value / 60)).padStart(2,'0')}:${String(value % 60).padStart(2,'0')}`; }
function recordQuestionTime() {
  if (!started || !questionFlowStarted || questionStartedAt === null) return;
  questionTimes[index] = (questionTimes[index] || 0) + (Date.now() - questionStartedAt);
  questionStartedAt = Date.now();
}
function formatQuestionTime(milliseconds) { return timeText(Math.floor((milliseconds || 0) / 1000)); }
function updateResultsButton() {
  const allAnswered = sectionItems.length > 0 && sectionItems.every((_, i) => String(answerMap[i] ?? '').trim().length > 0);
  const reachedLastQuestion = questionFlowStarted && index === sectionItems.length - 1;
  const canViewResults = started && questionFlowStarted && (allAnswered || reachedLastQuestion) && !finished;
  $('submit').hidden = !canViewResults;
  $('submit').disabled = !canViewResults;
}
function loadSection(reset = true) {
  if (mediaRecorder && mediaRecorder.state === 'recording') stopRecording();
  clearInterval(timer); timer = null; started = false; finished = false;
  $('resultCard').hidden = true;
  $('testCard').hidden = true;
  const mode = $('mode').value;
  const section = $('section').value;
  const supported = mode === 'academic';
  sectionItems = supported ? banks[section] : [];
  answerMap = {}; index = 0; questionTimes = []; questionStartedAt = null; questionFlowStartedAt = null; questionFlowStarted = false; rubricScores = {}; recordings = {};
  seconds = ($('duration').value === 'practice' ? 5 : durations[section]) * 60;
  $('clock').textContent = timeText(seconds);
  $('start').disabled = !supported;
  $('modeNote').textContent = supported
    ? 'Savollar tanlangan bo‘lim bo‘yicha tartiblangan. Javoblarni kiriting, so‘ng testni yakunlang.'
    : 'Berilgan mock test Academic formatida. General Training savollari PDF’da mavjud emas.';
  $('heading').textContent = `${section} · ${mode === 'academic' ? 'Academic' : 'General Training'}`;
  $('questionArea').hidden = !supported;
  $('instructions').textContent = !supported ? 'General Training savollari mavjud emas.' : (section === 'Listening' ? 'Audioyozuvni tinglang va javoblarni kiriting. Script test tugagach ochiladi.' : 'Javobni tanlang yoki kiriting.');
  $('prev').disabled = true;
  $('next').disabled = !supported || sectionItems.length < 2;
  $('submit').hidden = true; $('submit').disabled = true;
  if (supported) renderQuestion();
  else { $('counter').textContent = 'Savollar yo‘q'; $('questionArea').replaceChildren(); }
  $('recordingPanel').hidden = section !== 'Speaking' || !supported;
  $('selfAssessment').hidden = !['Writing','Speaking'].includes(section) || !supported;
}
function resetTest() {
  const params = new URLSearchParams();
  params.set('mode', $('mode').value);
  params.set('section', $('section').value);
  params.set('duration', $('duration').value);
  window.location.href = `${window.location.pathname}?${params.toString()}`;
}
function renderSelfAssessment(item, section) {
  const panel = $('selfAssessment'); panel.replaceChildren();
  if (!['Writing','Speaking'].includes(section)) { panel.hidden = true; return; }
  panel.hidden = false;
  const title = document.createElement('h4'); title.textContent = 'O‘zini baholash mezonlari'; panel.append(title);
  const criteria = section === 'Writing'
    ? [index === 0 ? 'Task Achievement' : 'Task Response', 'Coherence and Cohesion', 'Lexical Resource', 'Grammatical Range and Accuracy']
    : ['Fluency and Coherence', 'Lexical Resource', 'Grammatical Range and Accuracy', 'Pronunciation'];
  const note = document.createElement('p'); note.className = 'muted'; note.textContent = 'Har bir mezon uchun 1–9 oralig‘ida taxminiy o‘z bahoingizni tanlang.'; panel.append(note);
  const grid = document.createElement('div'); grid.className = 'rubric-grid';
  criteria.forEach((criterion) => {
    const label = document.createElement('label'); label.className = 'rubric-item'; label.append(document.createTextNode(criterion));
    const select = document.createElement('select'); select.setAttribute('aria-label', criterion);
    const empty = document.createElement('option'); empty.value = ''; empty.textContent = '—'; select.append(empty);
    for (let band = 1; band <= 9; band++) { const option = document.createElement('option'); option.value = String(band); option.textContent = String(band); select.append(option); }
    select.value = rubricScores[index]?.[criterion] || '';
    select.addEventListener('change', () => { rubricScores[index] ||= {}; rubricScores[index][criterion] = select.value; });
    label.append(select); grid.append(label);
  });
  panel.append(grid);
}
function readHistory() {
  try { return JSON.parse(localStorage.getItem(historyKey) || '[]'); } catch { return []; }
}
function saveAttempt(record) {
  const attempts = readHistory();
  const previous = attempts.find(item => item.section === record.section) || null;
  attempts.unshift(record); attempts.splice(20);
  try { localStorage.setItem(historyKey, JSON.stringify(attempts)); } catch { /* History remains visible in this result only. */ }
  return { attempts, previous };
}
function estimateBand(section, score) {
  const ranges = section === 'Listening'
    ? [[39,40,9],[37,38,8.5],[35,36,8],[32,34,7.5],[30,31,7],[26,29,6.5],[23,25,6],[18,22,5.5],[16,17,5],[13,15,4.5]]
    : [[39,40,9],[37,38,8.5],[35,36,8],[33,34,7.5],[30,32,7],[27,29,6.5],[23,26,6],[19,22,5.5],[15,18,5],[13,14,4.5]];
  return ranges.find(([low, high]) => score >= low && score <= high)?.[2] ?? '<4.5';
}
function renderAttemptHistory(attempts) {
  const panel = document.createElement('section'); panel.className = 'attempt-history';
  const title = document.createElement('h3'); title.textContent = 'Urinishlar tarixi'; panel.append(title);
  const caption = document.createElement('p'); caption.className = 'muted'; caption.textContent = 'Oxirgi 20 ta urinish ushbu qurilmada saqlanadi.'; panel.append(caption);
  if (!attempts.length) { const empty = document.createElement('p'); empty.textContent = 'Hozircha saqlangan natija yo‘q.'; panel.append(empty); return panel; }
  const table = document.createElement('table'); table.className = 'history-table';
  table.innerHTML = '<thead><tr><th>Sana</th><th>Bo‘lim</th><th>Natija</th><th>Band / self-score</th><th>Vaqt</th></tr></thead>';
  const body = document.createElement('tbody');
  attempts.forEach(attempt => {
    const row = body.insertRow();
    const band = attempt.score === null ? (attempt.rubricAverage === null || attempt.rubricAverage === undefined ? '—' : `${attempt.rubricAverage.toFixed(1)} / 9`) : (['Listening','Reading'].includes(attempt.section) ? estimateBand(attempt.section,attempt.score) : '—');
    [new Date(attempt.date).toLocaleString(uiLanguage === 'en' ? 'en-US' : 'uz-UZ'), attempt.section, attempt.score === null ? 'Qo‘lda baholash' : `${attempt.score}/${attempt.total}`, band, formatQuestionTime(attempt.timeMs)].forEach(value => { row.insertCell().textContent = value; });
  });
  table.append(body); panel.append(table); return panel;
}
function appendRubricSummary() {
  const entries = Object.entries(rubricScores).filter(([, values]) => Object.values(values).some(Boolean));
  if (!entries.length) return;
  const panel = document.createElement('section'); panel.className = 'rubric-summary';
  const title = document.createElement('h3'); title.textContent = 'O‘zini baholash natijalari'; panel.append(title);
  entries.forEach(([questionIndex, values]) => {
    const row = document.createElement('p');
    const ratings = Object.entries(values).filter(([, value]) => value).map(([name,value]) => `${name}: ${value}`).join(' · ');
    row.textContent = `Savol ${Number(questionIndex)+1}: ${ratings}`; panel.append(row);
  });
  $('feedback').append(panel);
}
function renderQuestion() {
  if (window.speechSynthesis?.speaking) window.speechSynthesis.cancel();
  const listeningAudio = document.getElementById('listeningAudio');
  if (listeningAudio) { listeningAudio.pause(); listeningAudio.currentTime = 0; }
  $('audioStatus').textContent = '';
  const item = sectionItems[index];
  $('heading').textContent = `${$('section').value} · Academic`;
  $('counter').textContent = `Savol ${index + 1} / ${sectionItems.length}`;
  $('bar').style.width = `${((index + 1) / sectionItems.length) * 100}%`;
  const section = $('section').value;
  $('passage').textContent = item.passage || '';
  $('passage').hidden = !item.passage || section === 'Listening';
  $('speakQuestion').hidden = section !== 'Listening' || !item.passage;
  $('speakQuestion').textContent = 'Listening matnini eshitish 🔊';
  $('question').textContent = item.q;
  const area = $('answerArea'); area.replaceChildren();
  renderSelfAssessment(item, section);
  $('recordingPanel').hidden = section !== 'Speaking';
  const playback = $('recordingPlayback');
  playback.hidden = !recordings[index];
  playback.src = recordings[index] || '';
  $('recordButton').disabled = Boolean(mediaRecorder && mediaRecorder.state === 'recording');
  $('stopRecordButton').disabled = !mediaRecorder || mediaRecorder.state !== 'recording';
  const saved = answerMap[index] || '';
  if (item.type === 'choice') {
    item.options.forEach((option) => {
      const label = document.createElement('label'); label.className = 'answer-option';
      const input = document.createElement('input'); input.type = 'radio'; input.name = 'answer';
      const value = option.match(/^(viii|vii|vi|iv|v|iii|ii|i|[A-H])\./i)?.[1] || option;
      input.value = value; input.checked = saved === value;
      input.addEventListener('change', () => { answerMap[index] = input.value; updateResultsButton(); });
      label.append(input, document.createTextNode(` ${option}`)); area.append(label);
    });
  } else if (section === 'Speaking') {
    const voiceNote = document.createElement('p'); voiceNote.className = 'voice-answer-note';
    voiceNote.textContent = answerMap[index] ? 'Ovozli javob yozildi. Xohlasangiz, qayta yozib olishingiz mumkin.' : 'Savolga javob berish uchun “Yozishni boshlash” tugmasini bosing; so‘ng yozuvni to‘xtating.';
    area.append(voiceNote);
  } else {
    const input = document.createElement('textarea');
    input.className = 'answer-input'; input.value = saved;
    input.placeholder = item.type === 'essay' ? 'Javobingizni shu yerga yozing…' : 'Javobingizni kiriting…';
    if (item.type !== 'essay') { input.rows = 2; input.classList.add('short-answer'); }
    input.addEventListener('input', () => {
      answerMap[index] = input.value;
      updateResultsButton();
      const words = input.value.trim() ? input.value.trim().split(/\s+/).length : 0;
      const wordCount = $('wordCount');
      if (wordCount) wordCount.textContent = item.minWords ? `${words} / ${item.minWords} so‘z` : `${words} so‘z`;
    });
    area.append(input);
    const note = document.createElement('div'); note.id = 'wordCount'; note.className = 'muted word-count';
    const words = saved.trim() ? saved.trim().split(/\s+/).length : 0;
    note.textContent = item.minWords ? `${words} / ${item.minWords} so‘z` : `${words} so‘z`;
    area.append(note);
  }
  $('prev').disabled = index === 0;
  $('next').disabled = index === sectionItems.length - 1;
  $('next').textContent = questionFlowStarted ? 'Keyingi savol →' : 'Savolni boshlash';
  updateResultsButton();
}
function goTo(delta) {
  if (mediaRecorder && mediaRecorder.state === 'recording') stopRecording();
  const input = $('answerArea').querySelector('textarea');
  if (input) answerMap[index] = input.value;
  recordQuestionTime();
  index = Math.max(0, Math.min(sectionItems.length - 1, index + delta));
  renderQuestion();
}
function finishTest() {
  if (finished) return;
  if (mediaRecorder && mediaRecorder.state === 'recording') stopRecording();
  const input = $('answerArea').querySelector('textarea');
  if (input) answerMap[index] = input.value;
  recordQuestionTime();
  finished = true; started = false; questionFlowStarted = false; questionStartedAt = null; questionFlowStartedAt = null; clearInterval(timer); timer = null;
  const graded = sectionItems.filter(item => item.answer !== undefined);
  let score = 0;
  graded.forEach((item, i) => {
    const answer = normalise(answerMap[sectionItems.indexOf(item)]);
    const accepted = String(item.answer).split('|').map(normalise);
    if (accepted.includes(answer)) score++;
  });
  $('feedback').replaceChildren();
  const totalQuestionTime = questionTimes.reduce((total, value) => total + (value || 0), 0);
  const rubricValues = Object.values(rubricScores).flatMap(values => Object.values(values)).filter(Boolean).map(Number);
  const rubricAverage = rubricValues.length ? rubricValues.reduce((sum, value) => sum + value, 0) / rubricValues.length : null;
  const sectionName = $('section').value;
  const attemptRecord = { date: new Date().toISOString(), section: sectionName, score: graded.length ? score : null, total: graded.length, accuracy: graded.length ? Math.round(score / graded.length * 100) : null, rubricAverage, timeMs: totalQuestionTime };
  const { attempts, previous } = saveAttempt(attemptRecord);
  const unanswered = sectionItems.filter((_, i) => !String(answerMap[i] ?? '').trim()).length;
  const accuracy = graded.length ? Math.round(score / graded.length * 100) : null;
  const overview = document.createElement('div'); overview.className = 'result-overview';
  const metrics = [
    ['Natija', graded.length ? `${score} / ${graded.length}` : (rubricAverage === null ? 'Qo‘lda baho' : `${rubricAverage.toFixed(1)} / 9`), 'metric-score'],
    ['Aniqlik', accuracy === null ? '—' : `${accuracy}%`, 'metric-accuracy'],
    ['Umumiy vaqt', formatQuestionTime(totalQuestionTime), 'metric-time'],
    ['Javobsiz savol', String(unanswered), 'metric-unanswered']
  ];
  metrics.forEach(([label, value, style]) => {
    const card = document.createElement('div'); card.className = `result-metric ${style}`;
    const caption = document.createElement('span'); caption.textContent = label;
    const figure = document.createElement('strong'); figure.textContent = value;
    card.append(caption, figure); overview.append(card);
  });
  if (accuracy !== null) {
    const track = document.createElement('div'); track.className = 'accuracy-track';
    const fill = document.createElement('div'); fill.className = 'accuracy-fill'; fill.style.width = `${accuracy}%`;
    track.append(fill); overview.append(track);
  } else {
    const note = document.createElement('p'); note.className = 'manual-review-note';
    note.textContent = 'Writing va Speaking javoblari rasmiy baholash mezonlari bo‘yicha o‘qituvchi yoki foydalanuvchi tomonidan tekshiriladi.';
    overview.append(note);
  }
  $('feedback').append(overview);
  if (graded.length && ['Listening','Reading'].includes(sectionName)) {
    const band = document.createElement('div'); band.className = 'band-estimate-panel';
    band.innerHTML = `<span>Taxminiy IELTS band</span><strong>${estimateBand(sectionName, score)}</strong><small>${sectionName}: ${score}/40 · jadval asosidagi taxmin</small>`; overview.append(band);
  }
  if (previous) {
    let delta = null; let unit = 'foiz punkt';
    if (attemptRecord.accuracy !== null && previous.accuracy !== null) delta = attemptRecord.accuracy - previous.accuracy;
    else if (rubricAverage !== null && previous.rubricAverage !== null && previous.rubricAverage !== undefined) { delta = rubricAverage - previous.rubricAverage; unit = 'band ball'; }
    if (delta !== null) {
      const comparison = document.createElement('p'); comparison.className = `attempt-comparison ${delta >= 0 ? 'improved' : 'declined'}`;
      comparison.textContent = `Oldingi ${sectionName} urinishiga nisbatan ${delta >= 0 ? '+' : ''}${delta.toFixed(unit === 'band ball' ? 1 : 0)} ${unit}.`; $('feedback').append(comparison);
    }
  }
  const table = document.createElement('table'); table.className = 'results-table';
  table.innerHTML = '<thead><tr><th>#</th><th>Savol</th><th>Sizning javobingiz</th><th>To‘g‘ri javob</th><th>Holati</th><th>Sarflangan vaqt</th></tr></thead>';
  const tbody = document.createElement('tbody');
  sectionItems.forEach((item, i) => {
    const tr = tbody.insertRow();
    const given = answerMap[i] || '';
    const expected = item.answer;
    const correct = expected !== undefined && String(expected).split('|').map(normalise).includes(normalise(given));
    const status = expected === undefined ? 'Qo‘lda baholanadi' : (correct ? '✓ To‘g‘ri' : '✗ Noto‘g‘ri');
    const values = [String(i + 1), item.q, given || 'Javob berilmagan', expected === undefined ? '—' : expected.split('|')[0], status, formatQuestionTime(questionTimes[i])];
    values.forEach((value, column) => {
      const cell = tr.insertCell(); cell.textContent = value;
      if (column === 2 && sectionName === 'Speaking' && recordings[i]) {
        const player = document.createElement('audio'); player.controls = true; player.src = recordings[i]; player.className = 'result-audio';
        cell.append(document.createElement('br'), player);
      }
      if (column === 4) cell.className = expected === undefined ? 'manual-status' : (correct ? 'correct-status' : 'wrong-status');
    });
    if (expected !== undefined) tr.className = correct ? 'correct-row' : 'wrong-row';
  });
  table.append(tbody); $('feedback').append(table);
  appendRubricSummary();
  if (sectionName === 'Listening') {
    const scriptsPanel = document.createElement('details'); scriptsPanel.className = 'transcript-panel';
    const summary = document.createElement('summary'); summary.textContent = 'Listening audio scriptlarini ko‘rish'; scriptsPanel.append(summary);
    scripts.Listening.forEach((text, i) => { const block = document.createElement('div'); block.className = 'transcript-block'; const title = document.createElement('h4'); title.textContent = `Section ${i+1}`; const paragraph = document.createElement('p'); paragraph.textContent = text; block.append(title, paragraph); scriptsPanel.append(block); });
    $('feedback').append(scriptsPanel);
  }
  $('feedback').append(renderAttemptHistory(attempts));
  $('resultCard').hidden = false; $('submit').hidden = true; $('submit').disabled = true; $('prev').disabled = true; $('next').disabled = true;
  $('resultCard').scrollIntoView({ behavior: 'smooth' });
}
function startTimer() {
  if (started || finished || $('mode').value !== 'academic') return;
  started = true; questionFlowStarted = false; questionStartedAt = null; questionFlowStartedAt = null; $('start').disabled = true; $('next').textContent = 'Savolni boshlash'; updateResultsButton();
  $('testCard').hidden = false;
  timer = setInterval(() => {
    seconds--; $('clock').textContent = timeText(seconds);
    if (seconds <= 0) finishTest();
  }, 1000);
}
async function startRecording() {
  if ($('section').value !== 'Speaking') return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { $('recordingStatus').textContent = 'Bu brauzer audio yozishni qo‘llamaydi.'; return; }
  try {
    activeAudioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const questionIndex = index;
    delete answerMap[questionIndex]; updateResultsButton();
    const note = document.querySelector('.voice-answer-note'); if (note) note.textContent = 'Ovoz yozilmoqda…';
    recordingChunks = [];
    mediaRecorder = new MediaRecorder(activeAudioStream);
    mediaRecorder.addEventListener('dataavailable', event => { if (event.data.size) recordingChunks.push(event.data); });
    mediaRecorder.addEventListener('stop', () => {
      const blob = new Blob(recordingChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      if (recordings[questionIndex]) URL.revokeObjectURL(recordings[questionIndex]);
      recordings[questionIndex] = URL.createObjectURL(blob);
      activeAudioStream?.getTracks().forEach(track => track.stop()); activeAudioStream = null;
      answerMap[questionIndex] = 'Ovozli javob yozildi';
      updateResultsButton();
      $('recordingStatus').textContent = 'Javob saqlandi. Qayta tinglashingiz yoki qayta yozishingiz mumkin.';
      if (questionIndex === index) { const note = document.querySelector('.voice-answer-note'); if (note) note.textContent = 'Ovozli javob yozildi. Xohlasangiz, qayta yozib olishingiz mumkin.'; $('recordingPlayback').src = recordings[questionIndex]; $('recordingPlayback').hidden = false; }
      $('recordButton').disabled = false; $('stopRecordButton').disabled = true;
    });
    mediaRecorder.start();
    $('recordButton').disabled = true; $('stopRecordButton').disabled = false;
    $('recordingStatus').textContent = 'Ovoz yozilmoqda…';
  } catch (error) {
    activeAudioStream?.getTracks().forEach(track => track.stop()); activeAudioStream = null;
    $('recordingStatus').textContent = error.name === 'NotAllowedError' ? 'Mikrofonga ruxsat berilmadi.' : 'Mikrofonni ishga tushirib bo‘lmadi.';
  }
}
function stopRecording() { if (mediaRecorder && mediaRecorder.state === 'recording') mediaRecorder.stop(); }
function speakQuestion() {
  const item = sectionItems[index];
  if ($('section').value !== 'Listening' || !item?.passage) return;
  const audio = $('listeningAudio');
  if (!audio) return;
  if (!audio.paused && !audio.ended) {
    audio.pause();
    $('speakQuestion').textContent = 'Davom ettirish ▶';
    $('audioStatus').textContent = 'Ovoz pauzada.';
    return;
  }
  const passageIndex = sectionItems.findIndex(candidate => candidate.passage === item.passage);
  const audioNumber = Math.floor(passageIndex / 10) + 1;
  if (passageIndex < 0 || audioNumber < 1 || audioNumber > 4) {
    $('audioStatus').textContent = 'Bu matn uchun audio topilmadi.';
    return;
  }
  const audioPath = `audio/listening-${audioNumber}.mp3`;
  if (!audio.src.endsWith(audioPath)) audio.src = audioPath;
  if (audio.ended) audio.currentTime = 0;
  audio.play().then(() => {
    $('speakQuestion').textContent = 'To‘xtatish ▪';
    $('audioStatus').textContent = 'Ryan · British English';
  }).catch(() => {
    $('speakQuestion').textContent = 'Listening matnini eshitish 🔊';
    $('audioStatus').textContent = 'Audio ishga tushmadi. Sahifani yangilab qayta urinib ko‘ring.';
  });
}
function applyTheme(theme){document.documentElement.dataset.theme=theme;const dark=theme==="dark",button=document.getElementById("themeToggle");if(button){button.setAttribute("aria-pressed",String(dark));button.setAttribute("aria-label",dark?"Light mode":"Dark mode");button.title=dark?"Light mode":"Dark mode";button.querySelector("span[aria-hidden]").textContent=dark?"\u2600\uFE0F":"\u263E";button.querySelector(".theme-label").textContent=dark?"Kun rejimi":"Tun rejimi"}}
function toggleTheme(){const next=document.documentElement.dataset.theme==="dark"?"light":"dark";try{localStorage.setItem("mock-theme",next)}catch{}applyTheme(next)}
let initialTheme="light";try{const savedTheme=localStorage.getItem("mock-theme");initialTheme=savedTheme==="dark"||savedTheme==="light"?savedTheme:(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light")}catch{}applyTheme(initialTheme);$('listeningAudio').addEventListener('ended', () => {
  $('speakQuestion').textContent = 'Listening matnini eshitish 🔊';
  $('audioStatus').textContent = 'Matn tugadi.';
});
$('speakQuestion').addEventListener('click', speakQuestion);
$('start').addEventListener('click', startTimer);
$('reset').type = 'button';
$('reset').onclick = (event) => { event.preventDefault(); resetTest(); };
$('prev').addEventListener('click', () => goTo(-1));
$('next').addEventListener('click', () => {
  if (!started) return;
  if (!questionFlowStarted) {
    index = 0;
    questionFlowStarted = true;
    questionStartedAt = Date.now();
    questionFlowStartedAt = Date.now();
    renderQuestion();
    return;
  }
  if (Date.now() - questionFlowStartedAt < 700) return;
  goTo(1);
});
$('submit').addEventListener('click', () => { if (confirm('Javoblaringizni yakunlab, natijani ko‘rasizmi?')) finishTest(); });
$('section').addEventListener('change', () => loadSection());
$('mode').addEventListener('change', () => loadSection());
$('duration').addEventListener('change', () => loadSection());

window.addEventListener('beforeunload', () => activeAudioStream?.getTracks().forEach(track => track.stop()));
$('recordButton').addEventListener('click', startRecording);
$('stopRecordButton').addEventListener('click', stopRecording);

const UI_TRANSLATIONS = {
  'Imtihon sozlamalari':'Test settings','IELTS turi':'IELTS type','Bo‘lim':'Section','savol':'questions','topshiriq':'tasks','Vaqt':'Time','To‘liq vaqt':'Full time','5 daqiqalik demo':'5-minute demo','Testni boshlash':'Start test','Qayta boshlash':'Restart','Savollar tanlangan bo‘lim bo‘yicha tartiblangan.':'Questions are arranged by the selected section.','Savollar tanlangan bo‘lim bo‘yicha tartiblangan. Javoblarni kiriting, so‘ng testni yakunlang.':'Questions are arranged by the selected section. Enter your answers, then finish the test.','Berilgan mock test Academic formatida. General Training savollari PDF’da mavjud emas.':'This mock test uses the Academic format. General Training questions are not available in the PDF.','General Training savollari mavjud emas.':'General Training questions are not available.','Audioyozuvni tinglang va javoblarni kiriting. Script test tugagach ochiladi.':'Listen to the recording and enter your answers. The transcript will be available after the test.','Javobni tanlang yoki kiriting.':'Choose or enter your answer.','Savollar yo‘q':'No questions','O‘zini baholash mezonlari':'Self-assessment criteria','Har bir mezon uchun 1–9 oralig‘ida taxminiy o‘z bahoingizni tanlang.':'Choose an estimated score from 1 to 9 for each criterion.','Urinishlar tarixi':'Attempt history','Oxirgi 20 ta urinish ushbu qurilmada saqlanadi.':'Your last 20 attempts are saved on this device.','Hozircha saqlangan natija yo‘q.':'No saved results yet.','Sana':'Date','Natija':'Result','Band / self-score':'Band / self-score','Qo‘lda baholash':'Manual score','O‘zini baholash natijalari':'Self-assessment results','Listening matnini eshitish 🔊':'Play listening audio 🔊','Ovozli javob yozildi. Xohlasangiz, qayta yozib olishingiz mumkin.':'Your spoken answer is recorded. You can record it again if you like.','Savolga javob berish uchun “Yozishni boshlash” tugmasini bosing; so‘ng yozuvni to‘xtating.':'Press “Start recording” to answer, then stop the recording.','Javobingizni shu yerga yozing…':'Write your answer here…','Javobingizni kiriting…':'Enter your answer…','Keyingi savol →':'Next question →','Savolni boshlash':'Begin question','Writing va Speaking javoblari rasmiy baholash mezonlari bo‘yicha o‘qituvchi yoki foydalanuvchi tomonidan tekshiriladi.':'Writing and Speaking answers are reviewed by a teacher or the user using official assessment criteria.','Taxminiy IELTS band':'Estimated IELTS band','jadval asosidagi taxmin':'table-based estimate','foiz punkt':'percentage points','band ball':'band points','Savol':'Question','Sizning javobingiz':'Your answer','To‘g‘ri javob':'Correct answer','Holati':'Status','Sarflangan vaqt':'Time spent','Qo‘lda baholanadi':'Manually reviewed','✓ To‘g‘ri':'✓ Correct','✗ Noto‘g‘ri':'✗ Incorrect','Javob berilmagan':'Not answered','Listening audio scriptlarini ko‘rish':'View listening transcripts','Natijalarni ko‘rish':'View results','Oldingi savol':'Previous question','Savolni eshitish 🔊':'Hear the question 🔊','Speaking audio yozuvi':'Speaking audio recording','Yozuv qurilmangizda qoladi va hech qayerga yuborilmaydi.':'Your recording stays on your device and is not sent anywhere.','Yozishni boshlash':'Start recording','Yozishni to‘xtatish':'Stop recording','Natijalarni ko‘rish':'View results','Chop etish / PDF':'Print / PDF','Test natijalari':'Test results','Javoblar, aniqlik va savollarga sarflangan vaqt.':'Answers, accuracy, and time spent on questions.','Kun rejimi':'Day mode','Tun rejimi':'Night mode','Til':'Language','Light mode':'Kun rejimini yoqish','Dark mode':'Tun rejimini yoqish','Tun rejimini yoqish':'Switch to dark mode','Kun rejimini yoqish':'Switch to light mode','Ovozli javob yozildi':'Spoken answer recorded','Ovozli javob yozildi. Xohlasangiz, qayta yozib olishingiz mumkin.':'Your spoken answer is recorded. You can record it again if you like.','Savolga javob berish uchun “Yozishni boshlash” tugmasini bosing; so‘ng yozuvni to‘xtating.':'Press “Start recording” to answer, then stop the recording.','Bu brauzer audio yozishni qo‘llamaydi.':'This browser does not support audio recording.','Ovoz yozilmoqda…':'Recording audio…','Javob saqlandi. Qayta tinglashingiz yoki qayta yozishingiz mumkin.':'Answer saved. You can listen to it or record again.','Mikrofonga ruxsat berilmadi.':'Microphone access was denied.','Mikrofonni ishga tushirib bo‘lmadi.':'Could not start the microphone.','Davom ettirish ▶':'Resume ▶','Ovoz pauzada.':'Audio paused.','Bu matn uchun audio topilmadi.':'No audio was found for this text.','To‘xtatish ▪':'Stop ▪','Ryan · British English':'Ryan · British English','Audio ishga tushmadi. Sahifani yangilab qayta urinib ko‘ring.':'Audio could not start. Refresh the page and try again.','Matn tugadi.':'Audio ended.','Javoblaringizni yakunlab, natijani ko‘rasizmi?':'Finish your answers and view your results?','Ovoz yozilmoqda': 'Recording audio','Independent practice tool · Rasmiy IELTS mahsuloti emas':'Independent practice tool · Not an official IELTS product','IELTS Academic · Full Mock Test 1':'IELTS Academic · Full Mock Test 1','Listening · 40 savol · 30 min':'Listening · 40 questions · 30 min','Reading · 40 savol · 60 min':'Reading · 40 questions · 60 min','Writing · 2 topshiriq · 60 min':'Writing · 2 tasks · 60 min','Speaking · 14 savol · 11–14 min':'Speaking · 14 questions · 11–14 min',
  'IELTS Academic mock testlarni onlayn ishlang':'Take an IELTS Academic mock test online','Rejapov Study’da IELTS Academic imtihoniga mustaqil tayyorlaning. Listening, Reading, Writing yoki Speaking bo‘limini tanlab, savollarni o‘z vaqtingizda bajaring.':'Prepare for IELTS Academic with Rejapov Study. Choose Listening, Reading, Writing, or Speaking and practise at your own pace.','To‘rtta IELTS bo‘limida mashq':'Practise all four IELTS sections','Listening va Reading savollariga javob bering, Writing topshiriqlarini yozing yoki Speaking savollariga ovozli javob yozib oling. Test yakunida javoblaringiz va sarflagan vaqtingizni ko‘rib chiqing. Writing va Speaking uchun natija avtomatik rasmiy band bahosi hisoblanmaydi.':'Answer Listening and Reading questions, write responses to Writing tasks, or record spoken answers. Review your answers and time after the test. Writing and Speaking results are not official band scores.','Bu mustaqil tayyorgarlik vositasi bo‘lib, rasmiy IELTS mahsuloti emas.':'This is an independent practice tool and is not an official IELTS product.'
};
let uiLanguage = 'uz';
function translateUiValue(value, language = uiLanguage) {
  if (language === 'uz') {
    for (const [uz, en] of Object.entries(UI_TRANSLATIONS)) if (value === en) return uz;
    let match = value.match(/^Question (\d+) \/ (\d+)$/); if (match) return 'Savol ' + match[1] + ' / ' + match[2];
    match = value.match(/^Question (\d+): (.*)$/); if (match) return 'Savol ' + match[1] + ': ' + match[2];
    match = value.match(/^(\d+) \/ (\d+) words$/); if (match) return match[1] + ' / ' + match[2] + ' so‘z';
    match = value.match(/^(\d+) words$/); if (match) return match[1] + ' so‘z';
    match = value.match(/^Previous (.+) attempt: ([+-]?\d+(?:\.\d+)?) (percentage points|band points)\.$/); if (match) return 'Oldingi ' + match[1] + ' urinishiga nisbatan ' + match[2] + ' ' + (match[3] === 'percentage points' ? 'foiz punkt' : 'band ball') + '.';
    match = value.match(/^Section: (\d+)\/40 · table-based estimate$/); if (match) return 'Section: ' + match[1] + '/40 · jadval asosidagi taxmin';
    return value;
  }
  if (UI_TRANSLATIONS[value]) return UI_TRANSLATIONS[value];
  let match = value.match(/^Savol (\d+) \/ (\d+)$/); if (match) return 'Question ' + match[1] + ' / ' + match[2];
  match = value.match(/^Savol (\d+): (.*)$/); if (match) return 'Question ' + match[1] + ': ' + match[2];
  match = value.match(/^(\d+) \/ (\d+) so‘z$/); if (match) return match[1] + ' / ' + match[2] + ' words';
  match = value.match(/^(\d+) so‘z$/); if (match) return match[1] + ' words';
  match = value.match(/^Oldingi (.+) urinishiga nisbatan ([+-]?\d+(?:\.\d+)?) (foiz punkt|band ball)\.$/); if (match) return 'Previous ' + match[1] + ' attempt: ' + match[2] + ' ' + (match[3] === 'foiz punkt' ? 'percentage points' : 'band points') + '.';
  match = value.match(/^(.+): (\d+)\/40 · jadval asosidagi taxmin$/); if (match) return match[1] + ': ' + match[2] + '/40 · table-based estimate';
  return value;
}
function translateUiNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const raw = node.nodeValue || '', trimmed = raw.trim();
    if (trimmed) { const translated = translateUiValue(trimmed); if (translated !== trimmed) node.nodeValue = raw.replace(trimmed, translated); }
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  for (const name of ['placeholder','aria-label','title']) {
    const value = node.getAttribute(name); if (value) { const translated = translateUiValue(value); if (translated !== value) node.setAttribute(name, translated); }
  }
  if (node.tagName === 'SCRIPT' || node.tagName === 'STYLE') return;
  node.childNodes.forEach(translateUiNode);
}
function setUiLanguage(language) {
  uiLanguage = language === 'en' ? 'en' : 'uz';
  try { localStorage.setItem('mock-language', uiLanguage); } catch {}
  document.documentElement.lang = uiLanguage;
  translateUiNode(document.body);
  const selector = document.getElementById('languageSelect'); if (selector) selector.value = uiLanguage;
  document.title = uiLanguage === 'en' ? 'IELTS Academic Mock Test Online | Rejapov Study' : 'IELTS Academic mock test online | Rejapov Study';
}
try { uiLanguage = localStorage.getItem('mock-language') === 'en' ? 'en' : 'uz'; } catch {}
setUiLanguage(uiLanguage);
document.getElementById('languageSelect')?.addEventListener('change', event => setUiLanguage(event.target.value));
new MutationObserver(records => records.forEach(record => {
  if (record.type === 'characterData') translateUiNode(record.target);
  else record.addedNodes.forEach(translateUiNode);
  if (record.type === 'attributes') translateUiNode(record.target);
})).observe(document.body, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:['placeholder','aria-label','title']});

const restartParams = new URLSearchParams(window.location.search);
if (['academic','general'].includes(restartParams.get('mode'))) $('mode').value = restartParams.get('mode');
if (Object.prototype.hasOwnProperty.call(banks, restartParams.get('section'))) $('section').value = restartParams.get('section');
if (['full','practice'].includes(restartParams.get('duration'))) $('duration').value = restartParams.get('duration');
loadSection();
