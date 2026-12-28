// Megafauna — daily word-parity game
// Daily data format: { "YYYY-MM-DD": ["target1", "target2", ... five targets] }

const DICTIONARY_FILE = "words_enable.txt";
const DAILY_PUZZLES_FILE = "daily-puzzles.json";
const STORAGE_PREFIX = "megafauna-daily-v2";
const SINGAPORE_TIME_ZONE = "Asia/Singapore";
const DEFAULT_HINT_TEXT = "Find out how many one-word solutions exist and their lengths.";

let dictionary = new Set();
let dictionaryLoaded = false;
let puzzleData = {};
let availableDates = [];
let selectedDate = "";
let dailyTargets = [];
let selectedPuzzleIndex = -1;
let session = null;
let activeSince = null;
let timerInterval = null;

let target = "";
let targetMask = 0;
let currentMask = 0;
let playedWords = [];
let addedPairs = "";
let puzzleSolved = false;
let attemptStarted = false;
let solutionHintUsed = false;
let solutionHintText = DEFAULT_HINT_TEXT;
let shuffledDisplay = "";
let manuallySimplified = false;
let puzzleSolveTime = null;
let lastShareText = "";

function normalizeWord(value) {
    return String(value ?? "").toLowerCase().normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z]/g, "");
}

function wordToMask(word) {
    let mask = 0;
    for (const letter of normalizeWord(word)) mask ^= (1 << (letter.charCodeAt(0) - 97));
    return mask;
}

function maskToLetters(mask) {
    let letters = "";
    for (let i = 0; i < 26; i++) if ((mask & (1 << i)) !== 0) letters += String.fromCharCode(97 + i).toUpperCase();
    return letters || "—";
}

function getSingaporeDate() {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: SINGAPORE_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date());
    const values = {};
    for (const part of parts) values[part.type] = part.value;
    return `${values.year}-${values.month}-${values.day}`;
}

function sessionStorageKey(date) { return `${STORAGE_PREFIX}:${date}:session`; }
function puzzleStorageKey(date, index) { return `${STORAGE_PREFIX}:${date}:puzzle:${index}`; }

function showMessage(message, type = "") {
    const element = document.getElementById("message");
    element.textContent = message;
    element.className = type;
}

function readJSON(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function saveSession() {
    if (!selectedDate || !session) return;
    try { localStorage.setItem(sessionStorageKey(selectedDate), JSON.stringify(session)); }
    catch (error) { console.warn("Could not save daily session:", error); }
}

function savePuzzleState() {
    if (!selectedDate || selectedPuzzleIndex < 0) return;
    const state = { currentMask, playedWords, addedPairs, puzzleSolved, attemptStarted, solutionHintUsed, solutionHintText, manuallySimplified, puzzleSolveTime };
    try { localStorage.setItem(puzzleStorageKey(selectedDate, selectedPuzzleIndex), JSON.stringify(state)); }
    catch (error) { console.warn("Could not save puzzle progress:", error); }
}

function readPuzzleState(date, index) {
    return readJSON(puzzleStorageKey(date, index));
}

function restorePuzzleState() {
    const saved = readPuzzleState(selectedDate, selectedPuzzleIndex) || {};
    currentMask = Number.isInteger(saved.currentMask) ? saved.currentMask : targetMask;
    playedWords = Array.isArray(saved.playedWords) ? saved.playedWords : [];
    addedPairs = typeof saved.addedPairs === "string" ? saved.addedPairs : "";
    puzzleSolved = Boolean(saved.puzzleSolved);
    attemptStarted = Boolean(saved.attemptStarted);
    solutionHintUsed = Boolean(saved.solutionHintUsed);
    solutionHintText = typeof saved.solutionHintText === "string" ? saved.solutionHintText : DEFAULT_HINT_TEXT;
    manuallySimplified = Boolean(saved.manuallySimplified);
    puzzleSolveTime = Number.isFinite(saved.puzzleSolveTime) ? saved.puzzleSolveTime : (puzzleSolved ? (session?.puzzleTimes?.[selectedPuzzleIndex] || 0) : null);
    shuffledDisplay = "";
}

async function loadGameData() {
    try {
        const [dictionaryResponse, puzzleResponse] = await Promise.all([fetch(DICTIONARY_FILE), fetch(DAILY_PUZZLES_FILE)]);
        if (!dictionaryResponse.ok) throw new Error(`Could not load ${DICTIONARY_FILE} (${dictionaryResponse.status}).`);
        if (!puzzleResponse.ok) throw new Error(`Could not load ${DAILY_PUZZLES_FILE} (${puzzleResponse.status}).`);
        const [dictionaryText, loadedPuzzleData] = await Promise.all([dictionaryResponse.text(), puzzleResponse.json()]);
        dictionary = new Set(dictionaryText.split(/\r?\n/).map(line => normalizeWord(line.trim())).filter(Boolean));
        dictionaryLoaded = true;
        if (!loadedPuzzleData || typeof loadedPuzzleData !== "object" || Array.isArray(loadedPuzzleData)) {
            throw new Error("daily-puzzles.json must be an object whose keys are dates.");
        }
        puzzleData = loadedPuzzleData;
        availableDates = Object.keys(puzzleData).filter(isValidDateKey).sort((a, b) => b.localeCompare(a));
        populateArchiveSelector();
        const today = getSingaporeDate();
        selectDate(Object.prototype.hasOwnProperty.call(puzzleData, today) ? today : (availableDates[0] || today));
    } catch (error) {
        console.error(error);
        document.getElementById("puzzleDateLabel").textContent = "Unable to load puzzles";
        document.getElementById("target").textContent = "—";
        showMessage(`${error.message} Make sure both data files are in the same folder as index.html.`, "error");
        document.getElementById("puzzlePicker").replaceChildren();
    }
}

function isValidDateKey(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function populateArchiveSelector() {
    const selector = document.getElementById("archiveSelect");
    selector.replaceChildren();
    if (!availableDates.length) {
        const option = document.createElement("option"); option.value = ""; option.textContent = "No dates configured";
        selector.appendChild(option); selector.disabled = true; return;
    }
    selector.disabled = false;
    for (const date of availableDates) {
        const option = document.createElement("option"); option.value = date;
        option.textContent = date === getSingaporeDate() ? `${date} · Today` : date;
        selector.appendChild(option);
    }
}

function stopActivePuzzleTimer() {
    if (activeSince === null || selectedPuzzleIndex < 0 || !session) return;
    const elapsed = Math.max(0, Date.now() - activeSince);
    session.puzzleTimes[selectedPuzzleIndex] = (session.puzzleTimes[selectedPuzzleIndex] || 0) + elapsed;
    activeSince = null;
    saveSession();
}

function startActivePuzzleTimer() {
    if (!session?.started || session.completed || selectedPuzzleIndex < 0 || activeSince !== null) return;
    activeSince = Date.now();
}

function getPuzzleElapsed(index) {
    const stored = session?.puzzleTimes?.[index] || 0;
    return stored + (index === selectedPuzzleIndex && activeSince !== null ? Math.max(0, Date.now() - activeSince) : 0);
}

function getTotalElapsed() {
    return dailyTargets.reduce((sum, _, index) => sum + getPuzzleElapsed(index), 0);
}

function formatTime(milliseconds) {
    const totalSeconds = Math.floor(milliseconds / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return hours > 0
        ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
        : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function updateTimerDisplay() {
    document.getElementById("totalTimer").textContent = formatTime(getTotalElapsed());
    for (let i = 0; i < 5; i++) {
        const timer = document.getElementById(`puzzleTime${i + 1}`);
        if (timer) timer.textContent = formatTime(getPuzzleElapsed(i));
    }
}

function startTimerRefresh() {
    if (timerInterval !== null) clearInterval(timerInterval);
    timerInterval = setInterval(updateTimerDisplay, 200);
    updateTimerDisplay();
}

function selectDate(date) {
    stopActivePuzzleTimer();
    if (timerInterval !== null) { clearInterval(timerInterval); timerInterval = null; }
    selectedDate = date;
    dailyTargets = Array.isArray(puzzleData[date]) && puzzleData[date].length === 5 ? puzzleData[date].slice() : [];
    if (dailyTargets.length !== 5 || dailyTargets.some(word => typeof word !== "string" || !normalizeWord(word))) dailyTargets = [];
    session = readJSON(sessionStorageKey(date)) || { started: false, completed: false, puzzleTimes: [0, 0, 0, 0, 0] };
    if (!Array.isArray(session.puzzleTimes) || session.puzzleTimes.length !== 5) session.puzzleTimes = [0, 0, 0, 0, 0];
    session.puzzleTimes = session.puzzleTimes.map(value => Number.isFinite(value) && value >= 0 ? value : 0);
    document.getElementById("archiveSelect").value = availableDates.includes(date) ? date : "";
    document.getElementById("headerDate").textContent = date || "DAILY PUZZLES";
    document.getElementById("puzzleDateLabel").textContent = date === getSingaporeDate() ? `TODAY · ${date}` : `ARCHIVE · ${date}`;
    selectedPuzzleIndex = 0;
    if (!dailyTargets.length) { selectedPuzzleIndex = -1; showNoPuzzleState(); return; }
    if (session.started && !session.completed) {
        const firstUnsolved = dailyTargets.findIndex((_, index) => !readPuzzleState(date, index)?.puzzleSolved);
        if (firstUnsolved !== -1) selectedPuzzleIndex = firstUnsolved;
    }
    renderPuzzlePicker();
    document.getElementById("startSection").hidden = session.started;
    document.getElementById("puzzlePicker").hidden = !session.started;
    document.getElementById("gameArea").hidden = !session.started;
    if (!session.started) {
        document.getElementById("totalTimer").textContent = "00:00";
        showMessage("Press Start when you're ready. All five targets will be revealed together.");
        return;
    }
    if (session.completed) { showDailyCompletion(); return; }
    loadSelectedPuzzle();
    startActivePuzzleTimer();
    startTimerRefresh();
}

function showNoPuzzleState() {
    stopActivePuzzleTimer();
    document.getElementById("startSection").hidden = true;
    document.getElementById("puzzlePicker").hidden = true;
    document.getElementById("gameArea").hidden = true;
    document.getElementById("dailyCompletion").hidden = true;
    document.getElementById("puzzlePicker").replaceChildren();
    showMessage("This date needs exactly five target words in daily-puzzles.json.", "error");
}

function renderPuzzlePicker() {
    const picker = document.getElementById("puzzlePicker");
    picker.replaceChildren();
    for (let i = 0; i < 5; i++) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "puzzle-tab";
        button.disabled = !session?.started || session.completed;
        const stars = document.createElement("span"); stars.className = "stars";
        stars.textContent = "★".repeat(i + 1) + "☆".repeat(4 - i);
        const label = document.createElement("span"); label.className = "tab-status";
        const time = document.createElement("span"); time.className = "tab-time"; time.id = `puzzleTime${i + 1}`;
        const state = readPuzzleState(selectedDate, i);
        label.textContent = state?.puzzleSolved ? "Solved" : `Puzzle ${i + 1}`;
        time.textContent = formatTime(session?.puzzleTimes?.[i] || 0);
        button.append(stars, label, time);
        if (i === selectedPuzzleIndex) button.classList.add("active");
        if (state?.attemptStarted || (session?.started && i === 0)) button.classList.add("attempted");
        if (state?.puzzleSolved) button.classList.add("solved");
        button.addEventListener("click", () => {
            if (!session?.started || session.completed || i === selectedPuzzleIndex) return;
            stopActivePuzzleTimer();
            selectedPuzzleIndex = i;
            loadSelectedPuzzle();
            startActivePuzzleTimer();
            updateTimerDisplay();
            renderPuzzlePicker();
        });
        picker.appendChild(button);
    }
}

function startDailyGame() {
    if (dailyTargets.length !== 5 || session.started) return;
    session.started = true;
    session.completed = false;
    session.puzzleTimes = [0, 0, 0, 0, 0];
    saveSession();
    document.getElementById("startSection").hidden = true;
    document.getElementById("puzzlePicker").hidden = false;
    document.getElementById("gameArea").hidden = false;
    selectedPuzzleIndex = 0;
    renderPuzzlePicker();
    loadSelectedPuzzle();
    startActivePuzzleTimer();
    startTimerRefresh();
    showMessage("The clock is running. Good luck!");
}

function loadSelectedPuzzle() {
    const rawTarget = dailyTargets[selectedPuzzleIndex];
    target = normalizeWord(rawTarget);
    targetMask = wordToMask(target);
    restorePuzzleState();
    if (session?.started && !attemptStarted) { attemptStarted = true; savePuzzleState(); }
    document.getElementById("target").textContent = rawTarget.toUpperCase();
    document.getElementById("difficultyLabel").textContent = "★".repeat(selectedPuzzleIndex + 1) + "☆".repeat(4 - selectedPuzzleIndex);
    document.getElementById("wordInput").value = "";
    document.getElementById("solutionHintResult").textContent = solutionHintText;
    document.getElementById("solutionHintButton").disabled = solutionHintUsed || puzzleSolved;
    renderRemaining();
    renderPlayedWords();
    renderPuzzleCompletion();
    setPuzzleControlsDisabled(puzzleSolved);
    if (puzzleSolved) showMessage("This puzzle is solved. Choose another puzzle.", "success");
    else if (attemptStarted) showMessage("Your attempt is in progress. Keep going.");
    else showMessage("Enter a word to begin.");
    renderPuzzlePicker();
    updateTimerDisplay();
}

function setPuzzleControlsDisabled(disabled) {
    document.getElementById("wordInput").disabled = disabled;
    document.querySelector('#wordForm button[type="submit"]').disabled = disabled;
    document.getElementById("shuffleButton").disabled = disabled;
    document.getElementById("addPairsButton").disabled = disabled;
    document.getElementById("revertButton").disabled = disabled;
    document.getElementById("simplifyButton").disabled = disabled;
    document.getElementById("solutionHintButton").disabled = disabled || solutionHintUsed;
}

function renderRemaining() {
    const remaining = document.getElementById("remaining");
    let baseLetters;
    if (shuffledDisplay) baseLetters = shuffledDisplay;
    else if (playedWords.length === 0 && !manuallySimplified) {
        const original = dailyTargets[selectedPuzzleIndex].toUpperCase();
        const hasRepeatedLetter = /(.)[\s\S]*\1/i.test(original.replace(/[^a-z]/gi, ""));
        baseLetters = hasRepeatedLetter ? original : maskToLetters(targetMask).toLowerCase();
    } else baseLetters = maskToLetters(currentMask).toLowerCase();
    remaining.textContent = `${baseLetters === "—" ? "—" : baseLetters}${addedPairs}`;
}

function simplifyLetters() {
    if (puzzleSolved) return;
    manuallySimplified = true;
    shuffledDisplay = "";
    renderRemaining();
    savePuzzleState();
}

function shuffleLetters() {
    if (puzzleSolved) return;
    let current = document.getElementById("remaining").textContent.replace(/—/g, "").replace(/[^a-z]/gi, "").toLowerCase();
    if (addedPairs && current.endsWith(addedPairs)) current = current.slice(0, -addedPairs.length);
    const letters = [...current];
    for (let i = letters.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [letters[i], letters[j]] = [letters[j], letters[i]];
    }
    shuffledDisplay = letters.join("") || "—";
    renderRemainingWithDisplay();
}

function renderRemainingWithDisplay() {
    document.getElementById("remaining").textContent = `${shuffledDisplay}${addedPairs}`;
}

function addPairs() {
    if (puzzleSolved) return;
    const input = window.prompt("Enter the letter(s) to add twice.");
    if (input === null || !input.trim()) return;
    const letters = normalizeWord(input);
    if (!letters) return showMessage("Please enter at least one letter.", "error");
    addedPairs += letters + letters;
    shuffledDisplay = "";
    renderRemaining();
    savePuzzleState();
}

function revertPairs() {
    if (puzzleSolved || !addedPairs) return;
    addedPairs = "";
    shuffledDisplay = "";
    renderRemaining();
    savePuzzleState();
}

function revealSolutionHint() {
    if (solutionHintUsed || puzzleSolved) return;
    solutionHintUsed = true;
    const lengths = [...dictionary].filter(word => word !== target && wordToMask(word) === targetMask)
        .map(word => word.length).sort((a, b) => a - b);
    solutionHintText = lengths.length === 0
        ? "No one-word solutions found in the dictionary."
        : `${lengths.length} one-word solution(s). Lengths: ${lengths.join(", ")}.`;
    document.getElementById("solutionHintResult").textContent = solutionHintText;
    document.getElementById("solutionHintButton").disabled = true;
    savePuzzleState();
}

function addWord(rawWord) {
    if (puzzleSolved) return;
    const word = normalizeWord(rawWord);
    if (!word) return showMessage("Enter a word first.", "error");
    if (!dictionaryLoaded) return showMessage("The dictionary is still loading.", "error");
    if (!dictionary.has(word)) return showMessage("That word is not in the ENABLE dictionary.", "error");
    if (word === target) return showMessage("You cannot submit the target word.", "error");
    attemptStarted = true;
    currentMask ^= wordToMask(word);
    playedWords.push(word);
    shuffledDisplay = "";
    document.getElementById("wordInput").value = "";
    renderPlayedWords();
    renderRemaining();
    if (currentMask === 0) finishPuzzle();
    else { showMessage("Word added. Keep going."); savePuzzleState(); }
}

function finishPuzzle() {
    puzzleSolved = true;
    stopActivePuzzleTimer();
    puzzleSolveTime = session.puzzleTimes[selectedPuzzleIndex] || 0;
    setPuzzleControlsDisabled(true);
    showMessage(`Puzzle solved in ${formatTime(session.puzzleTimes[selectedPuzzleIndex])}!`, "success");
    renderPuzzleCompletion();
    savePuzzleState();
    renderPuzzlePicker();
    if (dailyTargets.every((_, index) => readPuzzleState(selectedDate, index)?.puzzleSolved || (index === selectedPuzzleIndex && puzzleSolved))) {
        session.completed = true;
        saveSession();
        showDailyCompletion();
    }
    updateTimerDisplay();
}

function renderPlayedWords() {
    const list = document.getElementById("wordList");
    list.replaceChildren();
    for (const word of playedWords) {
        const item = document.createElement("li"); item.textContent = word; list.appendChild(item);
    }
    document.getElementById("wordCount").textContent = `${playedWords.length} ${playedWords.length === 1 ? "word" : "words"}`;
}

function renderPuzzleCompletion() {
    const playArea = document.getElementById("puzzlePlayArea");
    const summary = document.getElementById("solvedSummary");
    playArea.hidden = puzzleSolved;
    summary.hidden = !puzzleSolved;
    if (!puzzleSolved) return;
    document.getElementById("solvedTarget").textContent = dailyTargets[selectedPuzzleIndex].toUpperCase();
    const list = document.getElementById("solvedWordList");
    list.replaceChildren();
    for (const word of playedWords) {
        const item = document.createElement("li");
        item.textContent = word;
        list.appendChild(item);
    }
    document.getElementById("solvedPuzzleTime").textContent = formatTime(puzzleSolveTime ?? session.puzzleTimes[selectedPuzzleIndex] ?? 0);
}

function showDailyCompletion() {
    stopActivePuzzleTimer();
    if (timerInterval !== null) { clearInterval(timerInterval); timerInterval = null; }
    document.getElementById("gameArea").hidden = false;
    document.getElementById("dailyCompletion").hidden = false;
    document.getElementById("solvedSummary").hidden = true;
    const rows = dailyTargets.map((_, index) => {
        const elapsed = session.puzzleTimes[index] || 0;
        return `Puzzle ${index + 1} ${"★".repeat(index + 1)}  ${formatTime(elapsed)}`;
    });
    const total = session.puzzleTimes.reduce((sum, value) => sum + value, 0);
    const result = `MEGAFAUNA · DAILY RESULTS\n${selectedDate}\n\n${rows.join("\n")}\n\nTOTAL TIME  ${formatTime(total)}`;
    document.getElementById("dailyCompletionText").textContent = result;
    lastShareText = result;
    document.getElementById("totalTimer").textContent = formatTime(total);
    showMessage("All five puzzles solved. Excellent work!", "success");
    renderPuzzlePicker();
}

async function copyResult() {
    if (!lastShareText) return;
    const button = document.getElementById("shareButton");
    try {
        await navigator.clipboard.writeText(lastShareText);
        button.textContent = "Copied!";
    } catch {
        const temporary = document.createElement("textarea");
        temporary.value = lastShareText; document.body.appendChild(temporary); temporary.select();
        const copied = document.execCommand("copy"); temporary.remove();
        button.textContent = copied ? "Copied!" : "Copy unavailable";
    }
}

// If the player leaves the page, pause the currently selected puzzle's clock.
// Returning to the page resumes that puzzle; the total is the sum of puzzle clocks.
document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopActivePuzzleTimer();
    else if (session?.started && !session.completed && selectedPuzzleIndex >= 0) {
        startActivePuzzleTimer(); updateTimerDisplay();
    }
});

// Page events.
document.getElementById("startButton").addEventListener("click", startDailyGame);
document.getElementById("wordForm").addEventListener("submit", event => {
    event.preventDefault(); addWord(document.getElementById("wordInput").value);
});
document.getElementById("shuffleButton").addEventListener("click", shuffleLetters);
document.getElementById("addPairsButton").addEventListener("click", addPairs);
document.getElementById("revertButton").addEventListener("click", revertPairs);
document.getElementById("simplifyButton").addEventListener("click", simplifyLetters);
document.getElementById("solutionHintButton").addEventListener("click", revealSolutionHint);
document.getElementById("archiveSelect").addEventListener("change", event => {
    if (event.target.value) selectDate(event.target.value);
});
document.getElementById("todayButton").addEventListener("click", () => {
    const today = getSingaporeDate();
    if (Object.prototype.hasOwnProperty.call(puzzleData, today)) selectDate(today);
    else showMessage("No puzzles have been configured for today yet.");
});
document.getElementById("shareButton").addEventListener("click", copyResult);

loadGameData();
