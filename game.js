// Megafauna — daily game logic
// Required files: daily-puzzles.json and words_enable.txt
// No solver, equivalence finder, curated-challenge code, or devtools code.

const STORAGE_KEY = "megafauna-daily-v1";
const DAILY_FILE = "daily-puzzles.json";
const DICTIONARY_FILE = "words_enable.txt";

let dictionary = new Set();
let dailyData = {};
let currentDate = "";
let currentPuzzle = null;
let currentState = null;

// ---------- Basic utilities ----------

function normalizeWord(value) {
    return value.toLowerCase().replace(/[^a-z]/g, "");
}

function wordToMask(word) {
    let mask = 0;

    for (const letter of normalizeWord(word)) {
        mask ^= 1 << (letter.charCodeAt(0) - 97);
    }

    return mask >>> 0;
}

function singaporeDate() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Singapore",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());
}

function getSavedStates() {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch {
        return {};
    }
}

function saveState() {
    if (!currentPuzzle || !currentState) return;

    const allStates = getSavedStates();
    allStates[`${currentDate}:${currentPuzzle.id}`] = currentState;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(allStates));
}

function element(id) {
    return document.getElementById(id);
}

function setText(id, value) {
    const node = element(id);
    if (node) node.textContent = value;
}

function setDisabled(id, disabled) {
    const node = element(id);
    if (node) node.disabled = disabled;
}

// ---------- Loading ----------

async function startGame() {
    try {
        const [dictionaryResponse, puzzlesResponse] = await Promise.all([
            fetch(DICTIONARY_FILE),
            fetch(DAILY_FILE)
        ]);

        if (!dictionaryResponse.ok) {
            throw new Error(`Could not load ${DICTIONARY_FILE}.`);
        }
        if (!puzzlesResponse.ok) {
            throw new Error(`Could not load ${DAILY_FILE}.`);
        }

        dictionary = new Set(
            (await dictionaryResponse.text())
                .split(/\r?\n/)
                .map(word => word.trim().toLowerCase())
                .filter(word => /^[a-z]+$/.test(word))
        );

        dailyData = await puzzlesResponse.json();

        const today = singaporeDate();
        currentDate = today;

        const datePicker = element("archiveDate");
        if (datePicker) {
            datePicker.value = today;
            datePicker.max = today;
            datePicker.addEventListener("change", () => loadDate(datePicker.value));
        }

        loadDate(today);
        setText("gameStatus", `Dictionary loaded · ${dictionary.size.toLocaleString()} words`);
    } catch (error) {
        setText("gameStatus", `Unable to load the game: ${error.message}`);
        console.error(error);
    }
}

// ---------- Daily puzzle selection ----------

function loadDate(date) {
    currentDate = date;
    const puzzles = dailyData[date] || [];

    const selector = element("puzzleSelector");
    if (selector) {
        selector.replaceChildren();

        for (const puzzle of puzzles) {
            const option = document.createElement("option");
            option.value = puzzle.id;
            option.textContent =
                `${"★".repeat(puzzle.difficulty)}${"☆".repeat(5 - puzzle.difficulty)} — Puzzle ${puzzle.difficulty}`;
            selector.appendChild(option);
        }

        selector.onchange = () => {
            const selected = puzzles.find(p => p.id === selector.value);
            if (selected) loadPuzzle(selected);
        };
    }

    if (puzzles.length === 0) {
        currentPuzzle = null;
        currentState = null;
        setText("target", "—");
        setText("difficulty", "");
        setText("gameMessage", "No puzzles are available for this date.");
        setText("score", "100");
        setText("wordList", "");
        setDisabled("addWordButton", true);
        setDisabled("wordInput", true);
        return;
    }

    if (selector) selector.value = puzzles[0].id;
    loadPuzzle(puzzles[0]);
}

function loadPuzzle(puzzle) {
    currentPuzzle = puzzle;

    const allStates = getSavedStates();
    const key = `${currentDate}:${puzzle.id}`;

    currentState = allStates[key] || {
        mask: wordToMask(puzzle.target),
        words: [],
        score: 100,
        thinkingAidUsed: false,
        solutionHintUsed: false,
        addedPairs: "",
        committed: false,
        solved: false
    };

    setText("target", puzzle.target.toUpperCase());
    setText("difficulty", `${"★".repeat(puzzle.difficulty)}${"☆".repeat(5 - puzzle.difficulty)}`);
    setText("score", currentState.score);
    setText("gameMessage", currentState.solved ? "Solved!" : "");
    setText("thinkingAidStatus", currentState.thinkingAidUsed ? "Thinking Aid unlocked." : "Thinking Aid not used.");
    setText("solutionHintResult", currentState.solutionHintText || "");

    renderWordList();
    renderRemaining();
    updateControls();
}

// ---------- Display and controls ----------

function renderWordList() {
    const list = element("wordList");
    if (!list) return;

    list.replaceChildren();
    for (const word of currentState.words) {
        const item = document.createElement("li");
        item.textContent = word;
        list.appendChild(item);
    }
}

function renderRemaining() {
    const remaining = element("remaining");
    if (!remaining || !currentState) return;

    const letters = [];
    for (let i = 0; i < 26; i++) {
        if (currentState.mask & (1 << i)) {
            letters.push(String.fromCharCode(97 + i));
        }
    }

    remaining.textContent =
        (letters.join("") || "—") + currentState.addedPairs;
}

function updateControls() {
    const finished = currentState.solved;
    setDisabled("wordInput", finished);
    setDisabled("addWordButton", finished);
    setDisabled("thinkingAidButton", finished || currentState.thinkingAidUsed);
    setDisabled("solutionHintButton", finished || currentState.solutionHintUsed);

    const aidAvailable = currentState.thinkingAidUsed && !finished;
    setDisabled("shuffleButton", !aidAvailable);
    setDisabled("addPairsButton", !aidAvailable);
    setDisabled("revertButton", !aidAvailable);
}

function useThinkingAid() {
    if (!currentPuzzle || currentState.thinkingAidUsed || currentState.solved) return;

    currentState.thinkingAidUsed = true;
    currentState.score = Math.max(0, currentState.score - 20);

    setText("score", currentState.score);
    setText("thinkingAidStatus", "Thinking Aid unlocked.");
    renderRemaining();
    updateControls();
    saveState();
}

function shuffleLetters() {
    const node = element("remaining");
    if (!node || !currentState) return;

    const letters = node.textContent.split("");
    for (let i = letters.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [letters[i], letters[j]] = [letters[j], letters[i]];
    }
    node.textContent = letters.join("");
}

function addPairs() {
    if (!currentState || !currentState.thinkingAidUsed || currentState.solved) return;

    const input = prompt("Enter the letter(s) to add twice.");
    if (input === null) return;

    const letters = normalizeWord(input);
    if (!letters) return;

    currentState.addedPairs += letters + letters;
    renderRemaining();
    saveState();
}

function revertPairs() {
    if (!currentState || !currentState.thinkingAidUsed || currentState.solved) return;

    currentState.addedPairs = "";
    renderRemaining();
    saveState();
}

function revealSolutionHint() {
    if (!currentPuzzle || currentState.solutionHintUsed || currentState.solved) return;

    currentState.solutionHintUsed = true;
    currentState.score = Math.max(0, currentState.score - 20);

    const targetMask = wordToMask(currentPuzzle.target);
    const lengths = [];

    for (const word of dictionary) {
        if (word !== normalizeWord(currentPuzzle.target) &&
            wordToMask(word) === targetMask) {
            lengths.push(word.length);
        }
    }

    lengths.sort((a, b) => a - b);
    currentState.solutionHintText = lengths.length
        ? `${lengths.length} one-word solution(s); length(s): ${lengths.join(", ")}`
        : "No one-word solutions found in the dictionary.";

    setText("score", currentState.score);
    setText("solutionHintResult", currentState.solutionHintText);
    updateControls();
    saveState();
}

// ---------- XOR game ----------

function addWord() {
    if (!currentPuzzle || !currentState || currentState.solved) return;

    const input = element("wordInput");
    const word = normalizeWord(input ? input.value : "");

    if (!word) return;

    if (!dictionary.has(word)) {
        setText("gameMessage", "That word is not in the dictionary.");
        return;
    }

    if (word === normalizeWord(currentPuzzle.target)) {
        setText("gameMessage", "You cannot submit the target word.");
        return;
    }

    // The first valid submission commits the attempt.
    currentState.committed = true;
    currentState.words.push(word);
    currentState.mask = (currentState.mask ^ wordToMask(word)) >>> 0;

    if (input) {
        input.value = "";
        input.focus();
    }

    if (currentState.mask === 0) {
        currentState.solved = true;

        const count = currentState.words.length;
        const multiplier = count === 1 ? 1 :
            count === 2 ? 0.5 :
            count === 3 ? 0.25 : 0;

        currentState.score = Math.round(currentState.score * multiplier * 100) / 100;

        setText(
            "gameMessage",
            `Solved in ${count} word(s)! Final score: ${currentState.score}.`
        );
    } else {
        setText("gameMessage", "");
    }

    setText("score", currentState.score);
    renderWordList();
    renderRemaining();
    updateControls();
    saveState();
}

// ---------- Sharing ----------

async function shareResult() {
    if (!currentPuzzle || !currentState) return;

    const result = currentState.solved
        ? `Megafauna ${currentDate} · ${"★".repeat(currentPuzzle.difficulty)} · ${currentState.words.length} word(s) · ${currentState.score}/100`
        : `Megafauna ${currentDate} · ${"★".repeat(currentPuzzle.difficulty)} · In progress`;

    try {
        await navigator.clipboard.writeText(result);
        setText("gameMessage", "Result copied to clipboard.");
    } catch {
        setText("gameMessage", result);
    }
}

// ---------- Event wiring ----------

document.addEventListener("DOMContentLoaded", () => {
    const input = element("wordInput");
    if (input) {
        input.addEventListener("keydown", event => {
            if (event.key === "Enter") addWord();
        });
    }

    const onClick = (id, fn) => {
        const node = element(id);
        if (node) node.addEventListener("click", fn);
    };

    onClick("addWordButton", addWord);
    onClick("thinkingAidButton", useThinkingAid);
    onClick("shuffleButton", shuffleLetters);
    onClick("addPairsButton", addPairs);
    onClick("revertButton", revertPairs);
    onClick("solutionHintButton", revealSolutionHint);
    onClick("shareButton", shareResult);

    startGame();
});
