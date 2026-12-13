import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { setTheme as setAppTheme } from "@tauri-apps/api/app";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save } from "@tauri-apps/plugin-dialog";
import "./styles.css";

type EncryptionMode = "strong" | "compatible" | "secureContainer";
const secureCompressionPresets = ["none", "fast", "balanced", "smaller"] as const;
type SecureCompressionPreset = (typeof secureCompressionPresets)[number];
type ThemePreference = "system" | "light" | "dark";

const themeStorageKey = "orbizip-theme";
const systemThemeQuery = window.matchMedia("(prefers-color-scheme: dark)");

const secureCompressionLevels: Record<SecureCompressionPreset, number> = {
  none: 0,
  fast: 1,
  balanced: 6,
  smaller: 12
};

const secureCompressionNotes: Record<SecureCompressionPreset, string> = {
  none: "Packages files without compressing them. Contents and names are still encrypted.",
  fast: "Uses fast Zstandard compression before encryption.",
  balanced: "Uses Zstandard before encryption to balance speed and size. Recommended for most files.",
  smaller: "Spends more time on Zstandard compression to try to reduce size before encryption."
};

type ArchiveResult = {
  outputPath: string;
  fileCount: number;
  directoryCount: number;
  skippedCount: number;
  bytesIn: number;
  bytesOut: number;
  encryption: EncryptionMode;
  encrypted: boolean;
};

type ExtractResult = {
  outputDirectory: string;
  fileCount: number;
  directoryCount: number;
  skippedCount: number;
  bytesOut: number;
};

type ArchiveRequest = {
  sources: string[];
  outputPath: string;
  password: string;
  unencrypted: boolean;
  encryption: EncryptionMode;
  compressionLevel: number;
  overwrite: boolean;
};

type ExtractRequest = {
  archivePath: string;
  outputDirectory: string;
  password: string;
  overwrite: boolean;
};

const state = {
  sources: [] as string[],
  encryption: "compatible" as EncryptionMode,
  secureCompression: "balanced" as SecureCompressionPreset,
  task: "protect" as "protect" | "unlock",
  theme: readThemePreference(),
  busy: false
};

let pendingOpenArchive: string | undefined;

const els = {
  statusText: byId<HTMLElement>("statusText"),
  clearButton: byId<HTMLButtonElement>("clearButton"),
  themeSelect: byId<HTMLSelectElement>("themeSelect"),
  pickFilesButton: byId<HTMLButtonElement>("pickFilesButton"),
  pickFoldersButton: byId<HTMLButtonElement>("pickFoldersButton"),
  dropZone: byId<HTMLElement>("dropZone"),
  sourceList: byId<HTMLOListElement>("sourceList"),
  outputPath: byId<HTMLInputElement>("outputPath"),
  saveAsButton: byId<HTMLButtonElement>("saveAsButton"),
  passwordProtectControl: byId<HTMLElement>("passwordProtectControl"),
  passwordProtect: byId<HTMLInputElement>("passwordProtect"),
  passwordFields: byId<HTMLElement>("passwordFields"),
  password: byId<HTMLInputElement>("password"),
  confirmPassword: byId<HTMLInputElement>("confirmPassword"),
  passwordError: byId<HTMLElement>("passwordError"),
  showPassword: byId<HTMLInputElement>("showPassword"),
  modeSlider: byId<HTMLElement>("modeSlider"),
  modeThumb: byId<HTMLElement>("modeThumb"),
  compatibleLabel: byId<HTMLButtonElement>("compatibleLabel"),
  strongLabel: byId<HTMLButtonElement>("strongLabel"),
  secureLabel: byId<HTMLButtonElement>("secureLabel"),
  compatibleNote: byId<HTMLElement>("compatibleNote"),
  strongNote: byId<HTMLElement>("strongNote"),
  plainZipNote: byId<HTMLElement>("plainZipNote"),
  secureNote: byId<HTMLElement>("secureNote"),
  compressionToggle: byId<HTMLButtonElement>("compressionToggle"),
  compressionDetails: byId<HTMLElement>("compressionDetails"),
  compressionLevel: byId<HTMLInputElement>("compressionLevel"),
  compressionOutput: byId<HTMLOutputElement>("compressionOutput"),
  zipCompressionOptions: byId<HTMLElement>("zipCompressionOptions"),
  secureCompressionOptions: byId<HTMLElement>("secureCompressionOptions"),
  secureCompressionNote: byId<HTMLElement>("secureCompressionNote"),
  overwriteExisting: byId<HTMLInputElement>("overwriteExisting"),
  archiveAlert: byId<HTMLElement>("archiveAlert"),
  createButton: byId<HTMLButtonElement>("createButton"),
  resultPanel: byId<HTMLElement>("resultPanel"),
  protectTab: byId<HTMLButtonElement>("protectTab"),
  unlockTab: byId<HTMLButtonElement>("unlockTab"),
  protectWorkspace: byId<HTMLElement>("protectWorkspace"),
  unlockWorkspace: byId<HTMLElement>("unlockWorkspace"),
  unlockArchivePath: byId<HTMLInputElement>("unlockArchivePath"),
  pickArchiveButton: byId<HTMLButtonElement>("pickArchiveButton"),
  unlockOutputPath: byId<HTMLInputElement>("unlockOutputPath"),
  pickUnlockOutputButton: byId<HTMLButtonElement>("pickUnlockOutputButton"),
  unlockPassword: byId<HTMLInputElement>("unlockPassword"),
  unlockPasswordLabel: byId<HTMLElement>("unlockPasswordLabel"),
  showUnlockPassword: byId<HTMLInputElement>("showUnlockPassword"),
  overwriteUnlockExisting: byId<HTMLInputElement>("overwriteUnlockExisting"),
  unlockAlert: byId<HTMLElement>("unlockAlert"),
  unlockButton: byId<HTMLButtonElement>("unlockButton"),
  unlockResultPanel: byId<HTMLElement>("unlockResultPanel")
};

const secureCompressionButtons: Record<SecureCompressionPreset, HTMLButtonElement> = {
  none: byId("compressionNone"),
  fast: byId("compressionFast"),
  balanced: byId("compressionBalanced"),
  smaller: byId("compressionSmaller")
};

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing element: ${id}`);
  }
  return element as T;
}

function readThemePreference(): ThemePreference {
  const preference = document.documentElement.dataset.themePreference;
  return preference === "light" || preference === "dark" ? preference : "system";
}

function applyTheme(): void {
  const resolvedTheme =
    state.theme === "system" ? (systemThemeQuery.matches ? "dark" : "light") : state.theme;
  document.documentElement.dataset.theme = resolvedTheme;
  document.documentElement.dataset.themePreference = state.theme;
  els.themeSelect.value = state.theme;
  if (isTauri()) {
    void setAppTheme(state.theme === "system" ? null : state.theme).catch(() => undefined);
  }
}

function setThemePreference(theme: ThemePreference): void {
  state.theme = theme;
  try {
    localStorage.setItem(themeStorageKey, theme);
  } catch {
    // The current selection still applies for this session.
  }
  applyTheme();
}

function normalizeSelection(selection: string | string[] | null): string[] {
  if (!selection) {
    return [];
  }
  return Array.isArray(selection) ? selection : [selection];
}

function addSources(paths: string[]): void {
  const next = new Set(state.sources);
  for (const path of paths) {
    if (path.trim()) {
      next.add(path);
    }
  }
  state.sources = Array.from(next);
  if (!els.outputPath.value && state.sources.length > 0) {
    els.outputPath.value = suggestOutputPath();
  }
  renderSources();
  setStatus(state.sources.length ? `${state.sources.length} selected` : "Ready");
}

function renderSources(): void {
  els.sourceList.replaceChildren();

  if (state.sources.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty-row";
    empty.textContent = "No files selected";
    els.sourceList.append(empty);
    return;
  }

  state.sources.forEach((source, index) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    const path = document.createElement("small");
    const remove = document.createElement("button");

    name.textContent = basename(source);
    path.textContent = source;
    remove.type = "button";
    remove.textContent = "Remove";
    remove.title = `Remove ${basename(source)}`;
    remove.addEventListener("click", () => {
      state.sources.splice(index, 1);
      renderSources();
      setStatus(state.sources.length ? `${state.sources.length} selected` : "Ready");
    });

    item.append(name, path, remove);
    els.sourceList.append(item);
  });
}

function basename(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const trimmed = normalized.endsWith("/") ? normalized.slice(0, -1) : normalized;
  return trimmed.split("/").pop() || path;
}

function dirname(path: string): string {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return slash >= 0 ? path.slice(0, slash) : "";
}

function separatorFor(path: string): string {
  return path.includes("\\") ? "\\" : "/";
}

function stripExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function extensionForMode(mode: EncryptionMode = state.encryption): string {
  return mode === "secureContainer" ? ".zipenc" : ".zip";
}

function isSecureContainer(path: string): boolean {
  return path.toLowerCase().endsWith(".zipenc");
}

function isExtractableArchive(path: string): boolean {
  return isSecureContainer(path) || path.toLowerCase().endsWith(".zip");
}

function outputKindForMode(mode: EncryptionMode = state.encryption): string {
  return mode === "secureContainer" ? "container" : "archive";
}

function isEncryptionMode(value: string | undefined): value is EncryptionMode {
  return value === "compatible" || value === "strong" || value === "secureContainer";
}

function replaceKnownExtension(path: string, nextMode: EncryptionMode, previousMode?: EncryptionMode): string {
  const nextExtension = extensionForMode(nextMode);
  const previousExtension = previousMode ? extensionForMode(previousMode) : "";
  const lower = path.toLowerCase();

  if (previousExtension && lower.endsWith(previousExtension)) {
    return `${path.slice(0, -previousExtension.length)}${nextExtension}`;
  }
  if (lower.endsWith(".zipenc")) {
    return `${path.slice(0, -7)}${nextExtension}`;
  }
  if (lower.endsWith(".zip")) {
    return `${path.slice(0, -4)}${nextExtension}`;
  }
  return `${path}${nextExtension}`;
}

function suggestOutputPath(): string {
  if (state.sources.length === 0) {
    return "";
  }

  const first = state.sources[0];
  const parent = dirname(first);
  const separator = separatorFor(first);
  const name =
    state.sources.length === 1
      ? `${stripExtension(basename(first))}${extensionForMode()}`
      : `Archive${extensionForMode()}`;

  return parent ? `${parent}${separator}${name}` : name;
}

function setStatus(message: string, tone: "idle" | "busy" | "success" | "error" = "idle"): void {
  els.statusText.textContent = message;
  els.statusText.dataset.tone = tone;
}

function setArchiveAlert(message: string): void {
  els.archiveAlert.textContent = message;
  els.archiveAlert.hidden = !message;
}

function setUnlockAlert(message: string): void {
  els.unlockAlert.textContent = message;
  els.unlockAlert.hidden = !message;
}

function setBusy(busy: boolean): void {
  state.busy = busy;
  for (const element of [
    els.clearButton,
    els.pickFilesButton,
    els.pickFoldersButton,
    els.saveAsButton,
    els.passwordProtect,
    els.password,
    els.confirmPassword,
    els.showPassword,
    els.compatibleLabel,
    els.strongLabel,
    els.secureLabel,
    els.compressionToggle,
    els.compressionLevel,
    ...Object.values(secureCompressionButtons),
    els.overwriteExisting,
    els.createButton,
    els.protectTab,
    els.unlockTab,
    els.pickArchiveButton,
    els.pickUnlockOutputButton,
    els.unlockPassword,
    els.showUnlockPassword,
    els.overwriteUnlockExisting,
    els.unlockButton
  ]) {
    element.disabled = busy;
  }
  els.outputPath.readOnly = busy;
  els.unlockArchivePath.readOnly = busy;
  els.unlockOutputPath.readOnly = busy;
  renderCreateButton();
  renderUnlockControls();
  if (!busy) {
    showPendingOpenArchive();
  }
}

function renderTask(): void {
  const unlock = state.task === "unlock";
  els.protectWorkspace.hidden = unlock;
  els.unlockWorkspace.hidden = !unlock;
  els.protectTab.classList.toggle("is-active", !unlock);
  els.unlockTab.classList.toggle("is-active", unlock);
  els.protectTab.setAttribute("aria-selected", String(!unlock));
  els.unlockTab.setAttribute("aria-selected", String(unlock));
  els.clearButton.hidden = unlock;
  setStatus(unlock ? "Ready to unlock" : state.sources.length ? `${state.sources.length} selected` : "Ready");
}

function requiresPassword(): boolean {
  return state.encryption === "secureContainer" || els.passwordProtect.checked;
}

function renderCreateButton(): void {
  if (state.busy) {
    els.createButton.textContent = "Creating...";
  } else if (state.encryption === "secureContainer") {
    els.createButton.textContent = "Create Secure Container";
  } else {
    els.createButton.textContent = requiresPassword() ? "Create ZIP" : "Create Unencrypted ZIP";
  }
}

function renderEncryptionMode(): void {
  const compatible = state.encryption === "compatible";
  const strong = state.encryption === "strong";
  const secure = state.encryption === "secureContainer";
  els.modeSlider.dataset.mode = state.encryption;
  els.compatibleLabel.classList.toggle("is-active", compatible);
  els.strongLabel.classList.toggle("is-active", strong);
  els.secureLabel.classList.toggle("is-active", secure);
  els.compatibleLabel.setAttribute("aria-checked", String(compatible));
  els.strongLabel.setAttribute("aria-checked", String(strong));
  els.secureLabel.setAttribute("aria-checked", String(secure));
  const protectedArchive = requiresPassword();
  els.compatibleNote.hidden = !compatible || !protectedArchive;
  els.strongNote.hidden = !strong || !protectedArchive;
  els.plainZipNote.hidden = protectedArchive;
  els.secureNote.hidden = !secure;
  els.passwordProtectControl.hidden = secure;
  els.passwordFields.hidden = !protectedArchive;
  els.zipCompressionOptions.hidden = secure;
  els.secureCompressionOptions.hidden = !secure;
  els.overwriteExisting.nextElementSibling!.textContent =
    secure ? "Overwrite existing container" : "Overwrite existing archive";
  renderCreateButton();
}

function renderSecureCompression(): void {
  for (const preset of secureCompressionPresets) {
    const button = secureCompressionButtons[preset];
    const active = preset === state.secureCompression;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-checked", String(active));
    button.tabIndex = active ? 0 : -1;
  }
  els.secureCompressionNote.textContent = secureCompressionNotes[state.secureCompression];
}

function setSecureCompression(preset: SecureCompressionPreset): void {
  state.secureCompression = preset;
  renderSecureCompression();
}

function setEncryptionMode(nextMode: EncryptionMode): void {
  const previousMode = state.encryption;
  state.encryption = nextMode;
  if (els.outputPath.value) {
    els.outputPath.value = replaceKnownExtension(els.outputPath.value, state.encryption, previousMode);
  }
  renderEncryptionMode();
}

function renderUnlockControls(): void {
  const secure = isSecureContainer(els.unlockArchivePath.value.trim());
  els.unlockPasswordLabel.textContent = secure ? "Password (required)" : "Password (if protected)";
  els.unlockPassword.placeholder = secure ? "" : "Leave blank for an unencrypted ZIP";
  els.unlockButton.textContent = state.busy ? "Extracting..." : "Extract Archive";
}

function resetUnlockArchiveFeedback(): void {
  els.unlockPassword.value = "";
  els.showUnlockPassword.checked = false;
  els.unlockPassword.type = "password";
  els.unlockResultPanel.hidden = true;
  setUnlockAlert("");
  renderUnlockControls();
}

function openArchiveInUnlock(path: string): void {
  state.task = "unlock";
  els.unlockArchivePath.value = path;
  if (!els.unlockOutputPath.value) {
    els.unlockOutputPath.value = dirname(path);
  }
  resetUnlockArchiveFeedback();
  renderTask();
  setStatus(`Ready to unlock ${basename(path)}`);
  els.unlockPassword.focus();
}

function showPendingOpenArchive(): void {
  if (!state.busy && pendingOpenArchive) {
    const path = pendingOpenArchive;
    pendingOpenArchive = undefined;
    openArchiveInUnlock(path);
  }
}

async function drainPendingOpenFiles(): Promise<void> {
  try {
    const paths = await invoke<string[]>("take_pending_open_files");
    const [path] = paths.filter(isExtractableArchive).slice(-1);
    if (path) {
      pendingOpenArchive = path;
      showPendingOpenArchive();
    }
  } catch (error) {
    setStatus(`Could not read opened archive: ${String(error)}`, "error");
  }
}

function setPasswordError(message: string, focusTarget?: HTMLInputElement): void {
  els.passwordError.textContent = message;
  els.password.classList.toggle("is-invalid", Boolean(message));
  els.confirmPassword.classList.toggle("is-invalid", Boolean(message));
  els.password.setAttribute("aria-invalid", String(Boolean(message)));
  els.confirmPassword.setAttribute("aria-invalid", String(Boolean(message)));

  if (focusTarget) {
    focusTarget.focus();
  }
}

function clearPasswordErrorIfResolved(): void {
  const password = els.password.value;
  const confirm = els.confirmPassword.value;

  if (!password && !confirm) {
    return;
  }
  if (password && (!confirm || password === confirm)) {
    setPasswordError("");
  }
}

function validateRequest(): ArchiveRequest | null {
  const unencrypted = !requiresPassword();
  const password = unencrypted ? "" : els.password.value;
  const outputPath = els.outputPath.value.trim() || suggestOutputPath();

  setPasswordError("");
  setArchiveAlert("");

  if (state.sources.length === 0) {
    setArchiveAlert("Choose at least one source.");
    return null;
  }
  if (!outputPath) {
    setArchiveAlert("Choose a save path.");
    return null;
  }
  if (!unencrypted && !password) {
    setPasswordError("Password is required.", els.password);
    return null;
  }
  if (!unencrypted && password !== els.confirmPassword.value) {
    setPasswordError("Passwords do not match.", els.confirmPassword);
    return null;
  }

  const finalOutputPath = replaceKnownExtension(outputPath, state.encryption);
  els.outputPath.value = finalOutputPath;
  return {
    sources: state.sources,
    outputPath: finalOutputPath,
    password,
    unencrypted,
    encryption: state.encryption,
    compressionLevel:
      state.encryption === "secureContainer"
        ? secureCompressionLevels[state.secureCompression]
        : Number(els.compressionLevel.value),
    overwrite: els.overwriteExisting.checked
  };
}

function validateUnlockRequest(): ExtractRequest | null {
  const archivePath = els.unlockArchivePath.value.trim();
  const outputDirectory = els.unlockOutputPath.value.trim();
  const password = els.unlockPassword.value;

  setUnlockAlert("");

  if (!isExtractableArchive(archivePath)) {
    setUnlockAlert("Choose a .zip or .zipenc archive.");
    return null;
  }
  if (!outputDirectory) {
    setUnlockAlert("Choose a folder for the extracted files.");
    return null;
  }
  if (isSecureContainer(archivePath) && !password) {
    setUnlockAlert("Enter the password for this Secure Container.");
    els.unlockPassword.focus();
    return null;
  }

  return {
    archivePath,
    outputDirectory,
    password,
    overwrite: els.overwriteUnlockExisting.checked
  };
}

function renderResult(result: ArchiveResult): void {
  const encryption =
    result.encryption === "secureContainer"
      ? "Secure Container"
      : !result.encrypted
        ? "Unencrypted ZIP"
        : result.encryption === "strong"
          ? "AES-256 ZIP"
          : "ZipCrypto ZIP";
  els.resultPanel.hidden = false;
  els.resultPanel.replaceChildren();

  const title = document.createElement("strong");
  title.textContent = result.encryption === "secureContainer" ? "Container created" : "Archive created";

  const stats = document.createElement("p");
  stats.textContent = `${result.fileCount} files, ${result.directoryCount} folders, ${formatBytes(
    result.bytesOut
  )} output, ${encryption}`;

  const path = document.createElement("small");
  path.textContent = result.outputPath;

  els.resultPanel.append(title, stats, path);
}

function renderUnlockResult(result: ExtractResult): void {
  els.unlockResultPanel.hidden = false;
  els.unlockResultPanel.replaceChildren();

  const title = document.createElement("strong");
  title.textContent = "Archive extracted";

  const stats = document.createElement("p");
  stats.textContent = `${result.fileCount} files, ${result.directoryCount} folders, ${formatBytes(
    result.bytesOut
  )} restored`;

  const path = document.createElement("small");
  path.textContent = result.outputDirectory;

  els.unlockResultPanel.append(title, stats, path);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[index]}`;
}

els.pickFilesButton.addEventListener("click", async () => {
  addSources(normalizeSelection(await open({ multiple: true })));
});

els.pickFoldersButton.addEventListener("click", async () => {
  addSources(normalizeSelection(await open({ directory: true, multiple: true })));
});

els.clearButton.addEventListener("click", () => {
  state.sources = [];
  els.outputPath.value = "";
  setArchiveAlert("");
  els.resultPanel.hidden = true;
  renderSources();
  setStatus("Ready");
});

els.themeSelect.addEventListener("change", () => {
  const theme = els.themeSelect.value;
  if (theme === "system" || theme === "light" || theme === "dark") {
    setThemePreference(theme);
  }
});

const handleSystemThemeChange = (): void => {
  if (state.theme === "system") {
    applyTheme();
  }
};

if (typeof systemThemeQuery.addEventListener === "function") {
  systemThemeQuery.addEventListener("change", handleSystemThemeChange);
} else {
  systemThemeQuery.addListener(handleSystemThemeChange);
}

els.protectTab.addEventListener("click", () => {
  state.task = "protect";
  renderTask();
});

els.unlockTab.addEventListener("click", () => {
  state.task = "unlock";
  renderTask();
});

els.saveAsButton.addEventListener("click", async () => {
  const extension = extensionForMode().slice(1);
  const filterName = state.encryption === "secureContainer" ? "OrbiZip Container" : "ZIP Archive";
  const outputPath = await save({
    defaultPath: els.outputPath.value || suggestOutputPath(),
    filters: [{ name: filterName, extensions: [extension] }]
  });
  if (outputPath) {
    els.outputPath.value = replaceKnownExtension(outputPath, state.encryption);
    setArchiveAlert("");
  }
});

els.pickArchiveButton.addEventListener("click", async () => {
  const archivePath = await open({
    multiple: false,
    filters: [{ name: "Archives", extensions: ["zip", "zipenc"] }]
  });
  const [path] = normalizeSelection(archivePath);
  if (path) {
    openArchiveInUnlock(path);
  }
});

els.pickUnlockOutputButton.addEventListener("click", async () => {
  const outputPath = await open({ directory: true, multiple: false });
  const [path] = normalizeSelection(outputPath);
  if (path) {
    els.unlockOutputPath.value = path;
    setUnlockAlert("");
  }
});

for (const modeButton of [els.compatibleLabel, els.strongLabel, els.secureLabel]) {
  modeButton.addEventListener("click", () => {
    if (isEncryptionMode(modeButton.dataset.mode)) {
      setEncryptionMode(modeButton.dataset.mode);
    }
  });
}

for (const preset of secureCompressionPresets) {
  secureCompressionButtons[preset].addEventListener("click", () => setSecureCompression(preset));
}

els.secureCompressionOptions.addEventListener("keydown", (event) => {
  if (state.busy || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
    return;
  }

  event.preventDefault();
  const currentIndex = secureCompressionPresets.indexOf(state.secureCompression);
  const direction = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
  const count = secureCompressionPresets.length;
  const nextPreset = secureCompressionPresets[(currentIndex + direction + count) % count];
  setSecureCompression(nextPreset);
  secureCompressionButtons[nextPreset].focus();
});

els.modeSlider.addEventListener("keydown", (event) => {
  const modes: EncryptionMode[] = ["compatible", "strong", "secureContainer"];
  const currentIndex = modes.indexOf(state.encryption);
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    setEncryptionMode(modes[Math.max(0, currentIndex - 1)]);
  }
  if (event.key === "ArrowRight") {
    event.preventDefault();
    setEncryptionMode(modes[Math.min(modes.length - 1, currentIndex + 1)]);
  }
});

function renderPasswordVisibility(): void {
  const type = els.showPassword.checked ? "text" : "password";
  els.password.type = type;
  els.confirmPassword.type = type;
}

els.passwordProtect.addEventListener("change", () => {
  if (!els.passwordProtect.checked) {
    els.password.value = "";
    els.confirmPassword.value = "";
    els.showPassword.checked = false;
    renderPasswordVisibility();
  }
  setPasswordError("");
  renderEncryptionMode();
});

els.showPassword.addEventListener("change", renderPasswordVisibility);

els.showUnlockPassword.addEventListener("change", () => {
  els.unlockPassword.type = els.showUnlockPassword.checked ? "text" : "password";
});

els.password.addEventListener("input", clearPasswordErrorIfResolved);
els.confirmPassword.addEventListener("input", clearPasswordErrorIfResolved);

els.compressionLevel.addEventListener("input", () => {
  els.compressionOutput.value = els.compressionLevel.value;
});

els.outputPath.addEventListener("input", () => setArchiveAlert(""));
els.overwriteExisting.addEventListener("change", () => setArchiveAlert(""));
els.unlockArchivePath.addEventListener("input", resetUnlockArchiveFeedback);
els.unlockPassword.addEventListener("input", () => setUnlockAlert(""));
els.unlockOutputPath.addEventListener("input", () => setUnlockAlert(""));
els.overwriteUnlockExisting.addEventListener("change", () => setUnlockAlert(""));

els.compressionToggle.addEventListener("click", () => {
  const nextExpanded = els.compressionDetails.hidden;
  els.compressionDetails.hidden = !nextExpanded;
  els.compressionToggle.setAttribute("aria-expanded", String(nextExpanded));
  els.compressionToggle.classList.toggle("is-expanded", nextExpanded);
});

els.createButton.addEventListener("click", async () => {
  const request = validateRequest();
  if (!request || state.busy) {
    return;
  }

  setBusy(true);
  setStatus(`Creating ${outputKindForMode()}`, "busy");
  setArchiveAlert("");
  els.resultPanel.hidden = true;

  try {
    const result = await invoke<ArchiveResult>("create_archive", { request });
    renderResult(result);
    els.password.value = "";
    els.confirmPassword.value = "";
    setStatus("Done", "success");
  } catch (error) {
    setStatus("Ready", "idle");
    setArchiveAlert(String(error));
  } finally {
    setBusy(false);
  }
});

els.unlockButton.addEventListener("click", async () => {
  if (state.busy) {
    return;
  }
  const request = validateUnlockRequest();
  if (!request) {
    return;
  }

  setBusy(true);
  setStatus("Extracting archive", "busy");
  setUnlockAlert("");
  els.unlockResultPanel.hidden = true;

  try {
    const result = await invoke<ExtractResult>("extract_archive", { request });
    renderUnlockResult(result);
    els.unlockPassword.value = "";
    setStatus("Done", "success");
  } catch (error) {
    setStatus("Ready to unlock", "idle");
    setUnlockAlert(String(error));
  } finally {
    setBusy(false);
  }
});

applyTheme();
renderSources();
renderEncryptionMode();
renderSecureCompression();
renderUnlockControls();
renderTask();

if (isTauri()) {
  getCurrentWebview()
    .onDragDropEvent((event) => {
      els.dropZone.classList.toggle("is-over", event.payload.type === "over");
      if (event.payload.type === "drop" && !state.busy) {
        if (state.task === "unlock") {
          const path = event.payload.paths.find(isExtractableArchive);
          if (path) {
            openArchiveInUnlock(path);
          } else {
            setUnlockAlert("Drop a .zip or .zipenc archive to extract.");
          }
        } else {
          addSources(event.payload.paths);
        }
      }
      if (event.payload.type === "leave") {
        els.dropZone.classList.remove("is-over");
      }
    })
    .catch(() => {
      setStatus("File access is unavailable", "error");
    });

  listen("archive-opened", () => {
    void drainPendingOpenFiles();
  })
    .catch((error) => {
      setStatus(`Could not listen for opened archives: ${String(error)}`, "error");
    })
    .then(drainPendingOpenFiles);
}
