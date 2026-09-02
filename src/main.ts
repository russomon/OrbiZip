import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save } from "@tauri-apps/plugin-dialog";
import "./styles.css";

type EncryptionMode = "strong" | "compatible" | "secureContainer";
type SecureCompressionPreset = "fast" | "balanced" | "smaller";

const secureCompressionLevels: Record<SecureCompressionPreset, number> = {
  fast: 1,
  balanced: 6,
  smaller: 12
};

type ArchiveResult = {
  outputPath: string;
  fileCount: number;
  directoryCount: number;
  skippedCount: number;
  bytesIn: number;
  bytesOut: number;
  encryption: EncryptionMode;
};

type ContainerExtractResult = {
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
  encryption: EncryptionMode;
  compressionLevel: number;
  overwrite: boolean;
};

type ContainerExtractRequest = {
  containerPath: string;
  outputDirectory: string;
  password: string;
  overwrite: boolean;
};

const state = {
  sources: [] as string[],
  encryption: "compatible" as EncryptionMode,
  secureCompression: "balanced" as SecureCompressionPreset,
  task: "protect" as "protect" | "unlock",
  busy: false
};

const els = {
  statusText: byId<HTMLElement>("statusText"),
  clearButton: byId<HTMLButtonElement>("clearButton"),
  pickFilesButton: byId<HTMLButtonElement>("pickFilesButton"),
  pickFoldersButton: byId<HTMLButtonElement>("pickFoldersButton"),
  dropZone: byId<HTMLElement>("dropZone"),
  sourceList: byId<HTMLOListElement>("sourceList"),
  outputPath: byId<HTMLInputElement>("outputPath"),
  saveAsButton: byId<HTMLButtonElement>("saveAsButton"),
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
  secureNote: byId<HTMLElement>("secureNote"),
  compressionToggle: byId<HTMLButtonElement>("compressionToggle"),
  compressionDetails: byId<HTMLElement>("compressionDetails"),
  compressionLevel: byId<HTMLInputElement>("compressionLevel"),
  compressionOutput: byId<HTMLOutputElement>("compressionOutput"),
  zipCompressionOptions: byId<HTMLElement>("zipCompressionOptions"),
  secureCompressionOptions: byId<HTMLElement>("secureCompressionOptions"),
  compressionFast: byId<HTMLButtonElement>("compressionFast"),
  compressionBalanced: byId<HTMLButtonElement>("compressionBalanced"),
  compressionSmaller: byId<HTMLButtonElement>("compressionSmaller"),
  overwriteExisting: byId<HTMLInputElement>("overwriteExisting"),
  archiveAlert: byId<HTMLElement>("archiveAlert"),
  createButton: byId<HTMLButtonElement>("createButton"),
  resultPanel: byId<HTMLElement>("resultPanel"),
  protectTab: byId<HTMLButtonElement>("protectTab"),
  unlockTab: byId<HTMLButtonElement>("unlockTab"),
  protectWorkspace: byId<HTMLElement>("protectWorkspace"),
  unlockWorkspace: byId<HTMLElement>("unlockWorkspace"),
  unlockContainerPath: byId<HTMLInputElement>("unlockContainerPath"),
  pickContainerButton: byId<HTMLButtonElement>("pickContainerButton"),
  unlockOutputPath: byId<HTMLInputElement>("unlockOutputPath"),
  pickUnlockOutputButton: byId<HTMLButtonElement>("pickUnlockOutputButton"),
  unlockPassword: byId<HTMLInputElement>("unlockPassword"),
  showUnlockPassword: byId<HTMLInputElement>("showUnlockPassword"),
  overwriteUnlockExisting: byId<HTMLInputElement>("overwriteUnlockExisting"),
  unlockAlert: byId<HTMLElement>("unlockAlert"),
  unlockButton: byId<HTMLButtonElement>("unlockButton"),
  unlockResultPanel: byId<HTMLElement>("unlockResultPanel")
};

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing element: ${id}`);
  }
  return element as T;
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

function outputKindForMode(mode: EncryptionMode = state.encryption): string {
  return mode === "secureContainer" ? "container" : "archive";
}

function isEncryptionMode(value: string | undefined): value is EncryptionMode {
  return value === "compatible" || value === "strong" || value === "secureContainer";
}

function isSecureCompressionPreset(value: string | undefined): value is SecureCompressionPreset {
  return value === "fast" || value === "balanced" || value === "smaller";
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
    els.password,
    els.confirmPassword,
    els.showPassword,
    els.compatibleLabel,
    els.strongLabel,
    els.secureLabel,
    els.compressionToggle,
    els.compressionLevel,
    els.compressionFast,
    els.compressionBalanced,
    els.compressionSmaller,
    els.overwriteExisting,
    els.createButton,
    els.protectTab,
    els.unlockTab,
    els.pickContainerButton,
    els.pickUnlockOutputButton,
    els.unlockPassword,
    els.showUnlockPassword,
    els.overwriteUnlockExisting,
    els.unlockButton
  ]) {
    element.disabled = busy;
  }
  els.outputPath.readOnly = busy;
  els.unlockContainerPath.readOnly = busy;
  els.unlockOutputPath.readOnly = busy;
  els.createButton.textContent = busy
    ? "Creating..."
    : state.encryption === "secureContainer"
      ? "Create Container"
      : "Create ZIP";
  els.unlockButton.textContent = busy ? "Unlocking..." : "Unlock Container";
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
  els.compatibleNote.hidden = !compatible;
  els.strongNote.hidden = !strong;
  els.secureNote.hidden = !secure;
  els.zipCompressionOptions.hidden = secure;
  els.secureCompressionOptions.hidden = !secure;
  els.overwriteExisting.nextElementSibling!.textContent =
    secure ? "Overwrite existing container" : "Overwrite existing archive";
  els.createButton.textContent = secure ? "Create Container" : "Create ZIP";
}

function renderSecureCompression(): void {
  for (const button of [els.compressionFast, els.compressionBalanced, els.compressionSmaller]) {
    const active = button.dataset.preset === state.secureCompression;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-checked", String(active));
  }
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

function openContainerInUnlock(path: string): void {
  state.task = "unlock";
  els.unlockContainerPath.value = path;
  if (!els.unlockOutputPath.value) {
    els.unlockOutputPath.value = dirname(path);
  }
  els.unlockResultPanel.hidden = true;
  setUnlockAlert("");
  renderTask();
  setStatus(`Ready to unlock ${basename(path)}`);
  els.unlockPassword.focus();
}

async function drainPendingOpenFiles(): Promise<void> {
  try {
    const paths = await invoke<string[]>("take_pending_open_files");
    const [path] = paths.filter((candidate) => candidate.toLowerCase().endsWith(".zipenc")).slice(-1);
    if (path) {
      openContainerInUnlock(path);
    }
  } catch (error) {
    setStatus(`Could not read opened container: ${String(error)}`, "error");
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
  const password = els.password.value;
  const confirm = els.confirmPassword.value;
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
  if (!password) {
    setPasswordError("Password is required.", els.password);
    return null;
  }
  if (password !== confirm) {
    setPasswordError("Passwords do not match.", els.confirmPassword);
    return null;
  }

  const finalOutputPath = replaceKnownExtension(outputPath, state.encryption);
  els.outputPath.value = finalOutputPath;
  return {
    sources: state.sources,
    outputPath: finalOutputPath,
    password,
    encryption: state.encryption,
    compressionLevel:
      state.encryption === "secureContainer"
        ? secureCompressionLevels[state.secureCompression]
        : Number(els.compressionLevel.value),
    overwrite: els.overwriteExisting.checked
  };
}

function validateUnlockRequest(): ContainerExtractRequest | null {
  const containerPath = els.unlockContainerPath.value.trim();
  const outputDirectory = els.unlockOutputPath.value.trim();
  const password = els.unlockPassword.value;

  setUnlockAlert("");

  if (!containerPath) {
    setUnlockAlert("Choose a .zipenc container.");
    return null;
  }
  if (!outputDirectory) {
    setUnlockAlert("Choose where to unlock it.");
    return null;
  }
  if (!password) {
    setUnlockAlert("Password is required.");
    els.unlockPassword.focus();
    return null;
  }

  return {
    containerPath,
    outputDirectory,
    password,
    overwrite: els.overwriteUnlockExisting.checked
  };
}

function renderResult(result: ArchiveResult): void {
  const encryption =
    result.encryption === "secureContainer"
      ? "Secure Container"
      : result.encryption === "strong"
        ? "AES-256 ZIP"
        : "Compatible ZIP";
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

function renderUnlockResult(result: ContainerExtractResult): void {
  els.unlockResultPanel.hidden = false;
  els.unlockResultPanel.replaceChildren();

  const title = document.createElement("strong");
  title.textContent = "Container unlocked";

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
  const filterName = state.encryption === "secureContainer" ? "Zip Encrypt Container" : "ZIP Archive";
  const outputPath = await save({
    defaultPath: els.outputPath.value || suggestOutputPath(),
    filters: [{ name: filterName, extensions: [extension] }]
  });
  if (outputPath) {
    els.outputPath.value = replaceKnownExtension(outputPath, state.encryption);
    setArchiveAlert("");
  }
});

els.pickContainerButton.addEventListener("click", async () => {
  const containerPath = await open({
    multiple: false,
    filters: [{ name: "Zip Encrypt Container", extensions: ["zipenc"] }]
  });
  const [path] = normalizeSelection(containerPath);
  if (path) {
    openContainerInUnlock(path);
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

for (const presetButton of [els.compressionFast, els.compressionBalanced, els.compressionSmaller]) {
  presetButton.addEventListener("click", () => {
    if (isSecureCompressionPreset(presetButton.dataset.preset)) {
      setSecureCompression(presetButton.dataset.preset);
    }
  });
}

els.secureCompressionOptions.addEventListener("keydown", (event) => {
  const presets: SecureCompressionPreset[] = ["fast", "balanced", "smaller"];
  const currentIndex = presets.indexOf(state.secureCompression);
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
    return;
  }

  event.preventDefault();
  const direction = event.key === "ArrowLeft" ? -1 : 1;
  const nextIndex = Math.max(0, Math.min(presets.length - 1, currentIndex + direction));
  const nextPreset = presets[nextIndex];
  setSecureCompression(nextPreset);
  ({
    fast: els.compressionFast,
    balanced: els.compressionBalanced,
    smaller: els.compressionSmaller
  })[nextPreset].focus();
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

els.showPassword.addEventListener("change", () => {
  const type = els.showPassword.checked ? "text" : "password";
  els.password.type = type;
  els.confirmPassword.type = type;
});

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
els.unlockContainerPath.addEventListener("input", () => setUnlockAlert(""));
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
  const request = validateUnlockRequest();
  if (!request || state.busy) {
    return;
  }

  setBusy(true);
  setStatus("Unlocking container", "busy");
  setUnlockAlert("");
  els.unlockResultPanel.hidden = true;

  try {
    const result = await invoke<ContainerExtractResult>("extract_container", { request });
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

getCurrentWebview()
  .onDragDropEvent((event) => {
    els.dropZone.classList.toggle("is-over", event.payload.type === "over");
    if (event.payload.type === "drop") {
      if (state.task === "unlock") {
        const [containerPath] = event.payload.paths.filter((path) =>
          path.toLowerCase().endsWith(".zipenc")
        );
        if (containerPath) {
          openContainerInUnlock(containerPath);
        } else {
          setUnlockAlert("Drop a .zipenc container to unlock.");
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
    setStatus("Open the desktop app to use file access", "error");
  });

renderSources();
renderEncryptionMode();
renderSecureCompression();
renderTask();

listen("zipenc-opened", () => {
  void drainPendingOpenFiles();
}).catch((error) => {
  setStatus(`Could not listen for opened containers: ${String(error)}`, "error");
});

void drainPendingOpenFiles();
