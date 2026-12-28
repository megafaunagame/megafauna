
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
    return String(value ?? "").toLowerCase().replace(/[^a-z]/g, "");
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

function isValidDateKey(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;

    const parsed = new Date(`${date}T00:00:00Z`);

    return Number.isFinite(parsed.getTime()) &&
        parsed.toISOString().slice(0, 10) === date;
}

function getSavedStates() {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));

        return saved && typeof saved === "object" && !Array.isArray(saved)
            ? saved
            : {};
    } catch {
        return {};
    }
}

function saveState() {
    if (!currentPuzzle || !currentState) return;

    const allStates = getSavedStates();
    allStates[`${currentDate}:${currentPuzzle.index}`] = currentState;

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

        const rawDailyData = await puzzlesResponse.json();

        if (
            !rawDailyData ||
            typeof rawDailyData !== "object" ||
            Array.isArray(rawDailyData)
        ) {
            throw new Error(
                `${DAILY_FILE} must contain an object whose date keys map to arrays of target strings.`
            );
        }

        const today = singaporeDate();
        currentDate = today;

        // Only retain today's and earlier puzzles.
        // Future-dated entries cannot be loaded by the game.
        dailyData = {};

        for (const [date, targets] of Object.entries(rawDailyData)) {
            if (!isValidDateKey(date) || date > today) continue;

            if (
                !Array.isArray(targets) ||
                targets.length !== 5 ||
                !targets.every(
                    target =>
                        typeof target === "string" &&
                        normalizeWord(target).length > 0
                )
            ) {
                throw new Error(
                    `Invalid puzzle data for ${date}: expected exactly five non-empty target strings.`
                );
            }

            dailyData[date] = targets.map(target => normalizeWord(target));
        }

        const datePicker = element("archiveDate");

        if (datePicker) {
            datePicker.value = today;
            datePicker.max = today;
            datePicker.addEventListener("change", () => {
                loadDate(datePicker.value);
            });
        }

        loadDate(today);

        setText(
            "gameStatus",
            `Dictionary loaded · ${dictionary.size.toLocaleString()} words`
        );

    } catch (error) {
        setText("gameStatus", `Unable to load the game: ${error.message}`);
        console.error(error);
    }
}

// ---------- Daily puzzle selection ----------

function loadDate(date) {
    const today = singaporeDate();

    // Reject invalid dates and future dates.
    if (!isValidDateKey(date) || date > today) {
        const datePicker = element("archiveDate");

        if (datePicker) {
            datePicker.value = currentDate || today;
        }

        return;
    }

    currentDate = date;

    const targets = dailyData[date] || [];
    const selector = element("puzzleSelector");

    if (selector) {
        selector.replaceChildren();

        targets.forEach((target, index) => {
            const option = document.createElement("option");

            option.value = String(index);

            const difficulty = index + 1;

            option.textContent =
                `${"★".repeat(difficulty)}${"☆".repeat(5 - difficulty)} — Puzzle ${difficulty}`;

            selector.appendChild(option);
        });

        selector.disabled = targets.length === 0;

        selector.onchange = () => {
            loadPuzzle(Number(selector.value));
        };
    }

    if (targets.length === 0) {
        currentPuzzle = null;
        currentState = null;

        setText("target", "—");
        setText("difficulty", "");
        setText("gameMessage", "No puzzles are available for this date.");
        setText("score", "—");
        setText("wordList", "");
        setText("remaining", "");
        setText("thinkingAidStatus", "Not unlocked.");
        setText("solutionHintResult", "");

        updateControls();
        return;
    }

    loadPuzzle(0);
}

function loadPuzzle(index) {
    const targets = dailyData[currentDate] || [];

    if (!Number.isInteger(index) || index < 0 || index >= targets.length) {
        return;
    }

    const target = targets[index];

    // Difficulty comes from the position in the day's array.
    currentPuzzle = {
        target,
        index,
        difficulty: index + 1
    };

    const allStates = getSavedStates();
    const key = `${currentDate}:${index}`;
    const savedState = allStates[key];

    // Restore saved progress, if available.
    currentState = savedState &&
        Array.isArray(savedState.words) &&
        Number.isInteger(savedState.mask) &&
        typeof savedState.score === "number"
        ? {
            mask: savedState.mask >>> 0,
            words: savedState.words,
            score: savedState.score,
            thinkingAidUsed: Boolean(savedState.thinkingAidUsed),
            solutionHintUsed: Boolean(savedState.solutionHintUsed),
            solutionHintText:
                typeof savedState.solutionHintText === "string"
                    ? savedState.solutionHintText
                    : "",
            addedPairs:
                typeof savedState.addedPairs === "string"
                    ? savedState.addedPairs
                    : "",
            committed: Boolean(savedState.committed),
            solved: Boolean(savedState.solved),
            shuffledLetters: ""
        }
        : {
            mask: wordToMask(target),
            words: [],
            score: 100,
            thinkingAidUsed: false,
            solutionHintUsed: false,
            solutionHintText: "",
            addedPairs: "",
            committed: false,
            solved: false,
            shuffledLetters: ""
        };

    setText("target", target.toUpperCase());

    setText(
        "difficulty",
        `${"★".repeat(currentPuzzle.difficulty)}${"☆".repeat(5 - currentPuzzle.difficulty)}`
    );

    setText("score", currentState.score);
    setText("gameMessage", currentState.solved ? "Solved!" : "");

    setText(
        "thinkingAidStatus",
        currentState.thinkingAidUsed
            ? "Thinking Aid unlocked."
            : "Thinking Aid not used."
    );

    setText("solutionHintResult", currentState.solutionHintText || "");

    const input = element("wordInput");
    if (input) input.value = "";

    if (element("puzzleSelector")) {
        element("puzzleSelector").value = String(index);
    }

    renderWordList();
    renderRemaining();
    updateControls();
}

// ---------- Display and controls ----------

function renderWordList() {
    const list = element("wordList");
    if (!list) return;

    list.replaceChildren();

    if (!currentState) return;

    for (const word of currentState.words) {
        const item = document.createElement("li");
        item.textContent = word;
        list.appendChild(item);
    }
}

function renderRemaining() {
    const remaining = element("remaining");
    if (!remaining) return;

    if (!currentState) {
        remaining.textContent = "";
        return;
    }

    if (!currentState.thinkingAidUsed) {
        remaining.textContent =
            "Unlock Thinking Aid to reveal the remaining letters.";
        return;
    }

    const letters = [];

    for (let i = 0; i < 26; i++) {
        if (currentState.mask & (1 << i)) {
            letters.push(String.fromCharCode(97 + i));
        }
    }

    const expected = letters.join("") + currentState.addedPairs;
    const previousOrder = currentState.shuffledLetters || "";

    const sameLetters =
        previousOrder.length === expected.length &&
        previousOrder.split("").sort().join("") ===
        expected.split("").sort().join("");

    if (!sameLetters) {
        currentState.shuffledLetters = "";
    }

    remaining.textContent =
        (sameLetters ? previousOrder : expected) || "—";
}

function updateControls() {
    const hasPuzzle = Boolean(currentPuzzle && currentState);
    const finished = !hasPuzzle || currentState.solved;

    setDisabled("wordInput", finished);
    setDisabled("addWordButton", finished);

    setDisabled(
        "thinkingAidButton",
        finished || currentState?.thinkingAidUsed
    );

    setDisabled(
        "solutionHintButton",
        finished || currentState?.solutionHintUsed
    );

    setDisabled("shareButton", !hasPuzzle);

    const aidAvailable =
        hasPuzzle &&
        currentState.thinkingAidUsed &&
        !currentState.solved;

    setDisabled("shuffleButton", !aidAvailable);
    setDisabled("addPairsButton", !aidAvailable);
    setDisabled("revertButton", !aidAvailable);
}

function useThinkingAid() {
    if (
        !currentPuzzle ||
        !currentState ||
        currentState.thinkingAidUsed ||
        currentState.solved
    ) {
        return;
    }

    currentState.thinkingAidUsed = true;
    currentState.score = Math.max(0, currentState.score - 20);

    setText("score", currentState.score);
    setText("thinkingAidStatus", "Thinking Aid unlocked.");

    renderRemaining();
    updateControls();
    saveState();
}

function shuffleLetters() {
    if (
        !currentState ||
        !currentState.thinkingAidUsed ||
        currentState.solved
    ) {
        return;
    }

    const letters = [];

    for (let i = 0; i < 26; i++) {
        if (currentState.mask & (1 << i)) {
            letters.push(String.fromCharCode(97 + i));
        }
    }

    letters.push(...currentState.addedPairs);

    for (let i = letters.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [letters[i], letters[j]] = [letters[j], letters[i]];
    }

    currentState.shuffledLetters = letters.join("");

    renderRemaining();
    saveState();
}

function addPairs() {
    if (
        !currentState ||
        !currentState.thinkingAidUsed ||
        currentState.solved
    ) {
        return;
    }

    const input = prompt("Enter the letter(s) to add twice.");

    if (input === null) return;

    const letters = normalizeWord(input);
    if (!letters) return;

    currentState.addedPairs += letters + letters;
    currentState.shuffledLetters = "";

    renderRemaining();
    saveState();
}

function revertPairs() {
    if (
        !currentState ||
        !currentState.thinkingAidUsed ||
        currentState.solved
    ) {
        return;
    }

    currentState.addedPairs = "";
    currentState.shuffledLetters = "";

    renderRemaining();
    saveState();
}

function revealSolutionHint() {
    if (
        !currentPuzzle ||
        !currentState ||
        currentState.solutionHintUsed ||
        currentState.solved
    ) {
        return;
    }

    currentState.solutionHintUsed = true;
    currentState.score = Math.max(0, currentState.score - 20);

    const targetMask = wordToMask(currentPuzzle.target);
    const targetWord = normalizeWord(currentPuzzle.target);
    const lengths = [];

    for (const word of dictionary) {
        if (
            word !== targetWord &&
            wordToMask(word) === targetMask
        ) {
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
    if (!currentPuzzle || !currentState || currentState.solved) {
        return;
    }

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

    currentState.committed = true;
    currentState.words.push(word);

    currentState.mask =
        (currentState.mask ^ wordToMask(word)) >>> 0;

    currentState.shuffledLetters = "";

    if (input) {
        input.value = "";
        input.focus();
    }

    if (currentState.mask === 0) {
        currentState.solved = true;

        const count = currentState.words.length;

        const multiplier =
            count === 1 ? 1 :
            count === 2 ? 0.5 :
            count === 3 ? 0.25 : 0;

        currentState.score =
            Math.round(currentState.score * multiplier * 100) / 100;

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
