export const STORAGE_KEY = "fern-theme";

/** Runs before first paint so a saved light theme does not flash dark. */
export const THEME_SCRIPT = `try{if(localStorage.getItem("${STORAGE_KEY}")==="light")document.documentElement.dataset.theme="light"}catch{}`;
