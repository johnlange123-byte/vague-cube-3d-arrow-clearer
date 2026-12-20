import './styles.css';
import { CubeAwayEngine } from './game/engine';
import { HapticsEngine } from './game/haptics';
import { CubeAwayScene3D } from './game/scene3d';
import { HANDCRAFTED_STAGE_COUNT, listHandcraftedStages } from './game/stages';
import type { SaveData } from './game/types';
import { createIcon } from './ui/icons';
import { loadSaveData, persistSaveData, recordStageCompletion } from './ui/storage';

class CubeAwayApp {
  private readonly root: HTMLElement;
  private readonly engine: CubeAwayEngine;
  private readonly haptics: HapticsEngine;
  private readonly scene3d: CubeAwayScene3D;
  private save: SaveData;

  // HUD references
  private stageTitleEl!: HTMLDivElement;
  private remainingEl!: HTMLSpanElement;
  private movesEl!: HTMLSpanElement;
  private clashesSepEl!: HTMLSpanElement;
  private clashesEl!: HTMLSpanElement;
  private progressFillEl!: HTMLDivElement;
  private hapticsBtn!: HTMLButtonElement;
  private undoBtn!: HTMLButtonElement;
  private hintBtn!: HTMLButtonElement;
  private gestureCueEl!: HTMLDivElement;

  // Modals
  private stagesBackdrop!: HTMLDivElement;
  private stagesSubtitleEl!: HTMLParagraphElement;
  private stagesGridEl!: HTMLDivElement;
  private endlessBtnTitleEl!: HTMLDivElement;
  private endlessBtnSubEl!: HTMLDivElement;

  private winBackdrop!: HTMLDivElement;
  private winTitleEl!: HTMLHeadingElement;
  private winMovesEl!: HTMLSpanElement;
  private winBestEl!: HTMLSpanElement;
  private winStreakEl!: HTMLSpanElement;

  private winTimerId: number | null = null;
  private cueDismissed = false;

  constructor(root: HTMLElement) {
    this.root = root;
    this.save = loadSaveData();
    this.haptics = new HapticsEngine(this.save.hapticsEnabled, true);

    const urlStage = this.readStageParam();
    const initialStageId = urlStage ?? this.save.currentStageId;
    this.engine = new CubeAwayEngine(initialStageId);

    // Restore an in-progress run if it matches the active stage cleanly (and no URL override)
    if (
      urlStage === null &&
      this.save.activeRun &&
      this.save.activeRun.stageId === this.save.currentStageId &&
      this.save.activeRun.removedArrowIds.length > 0
    ) {
      const ok = this.engine.restoreRunState(this.save.activeRun);
      if (ok && this.engine.isCleared()) {
        this.engine.resetStage();
      }
      if (ok) {
        this.cueDismissed = true;
      }
    }

    const viewport = this.buildDom();

    this.scene3d = new CubeAwayScene3D(viewport, {
      onTapArrow: (arrowId) => this.handleArrowTap(arrowId),
      onUserOrbit: () => this.dismissGestureCue(),
    });

    const stage = this.engine.getStage();
    this.scene3d.loadBoard(stage.gridSize, this.engine.getActiveArrows(), true);
    this.syncHud();
    this.registerServiceWorker();
  }

  private readStageParam(): number | null {
    try {
      const params = new URLSearchParams(window.location.search);
      const raw = params.get('stage');
      if (!raw) return null;
      const n = Number(raw);
      if (Number.isInteger(n) && n >= 1) return n;
    } catch {
      // Ignore invalid URL environments
    }
    return null;
  }

  private buildDom(): HTMLDivElement {
    this.root.replaceChildren();

    const viewport = document.createElement('div');
    viewport.className = 'stage-viewport';
    viewport.setAttribute('aria-label', '3D arrow cube puzzle');
    this.root.appendChild(viewport);

    // Top HUD
    const topHud = document.createElement('header');
    topHud.className = 'top-hud';

    const topInner = document.createElement('div');
    topInner.className = 'top-hud-inner';

    const topRow = document.createElement('div');
    topRow.className = 'top-row';

    const identity = document.createElement('div');
    identity.className = 'stage-identity';

    this.stageTitleEl = document.createElement('div');
    this.stageTitleEl.className = 'stage-title';

    const meta = document.createElement('div');
    meta.className = 'stage-meta';

    this.remainingEl = document.createElement('span');
    const sep1 = document.createElement('span');
    sep1.className = 'meta-sep';
    sep1.textContent = '·';
    this.movesEl = document.createElement('span');

    this.clashesSepEl = document.createElement('span');
    this.clashesSepEl.className = 'meta-sep';
    this.clashesSepEl.textContent = '·';
    this.clashesEl = document.createElement('span');

    meta.append(this.remainingEl, sep1, this.movesEl, this.clashesSepEl, this.clashesEl);
    identity.append(this.stageTitleEl, meta);

    const topActions = document.createElement('div');
    topActions.className = 'top-actions';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'icon-btn';
    resetBtn.setAttribute('aria-label', 'Reset stage');
    resetBtn.title = 'Reset stage';
    resetBtn.appendChild(createIcon('reset', 18));
    resetBtn.addEventListener('click', () => this.handleReset());

    this.hapticsBtn = document.createElement('button');
    this.hapticsBtn.type = 'button';
    this.hapticsBtn.className = 'icon-btn';
    this.hapticsBtn.addEventListener('click', () => this.handleToggleHaptics());

    topActions.append(resetBtn, this.hapticsBtn);
    topRow.append(identity, topActions);

    const progressTrack = document.createElement('div');
    progressTrack.className = 'progress-track';
    this.progressFillEl = document.createElement('div');
    this.progressFillEl.className = 'progress-fill';
    this.progressFillEl.style.width = '100%';
    this.progressFillEl.style.transform = 'scaleX(0)';
    progressTrack.appendChild(this.progressFillEl);

    topInner.append(topRow, progressTrack);
    topHud.appendChild(topInner);
    this.root.appendChild(topHud);

    // Subtle gesture hint
    this.gestureCueEl = document.createElement('div');
    this.gestureCueEl.className = this.cueDismissed ? 'gesture-cue is-hidden' : 'gesture-cue';
    this.gestureCueEl.textContent = 'Tap an arrow to clear · Drag to rotate';
    this.root.appendChild(this.gestureCueEl);

    // Bottom HUD action bar
    const bottomHud = document.createElement('nav');
    bottomHud.className = 'bottom-hud';
    bottomHud.setAttribute('aria-label', 'Puzzle controls');

    const bottomBar = document.createElement('div');
    bottomBar.className = 'bottom-bar';

    this.undoBtn = this.createActionButton('undo', 'Undo', () => this.handleUndo());
    this.hintBtn = this.createActionButton('hint', 'Hint', () => this.handleHint());
    const recenterBtn = this.createActionButton('recenter', 'Center', () => this.handleRecenter());
    const stagesBtn = this.createActionButton('stages', 'Stages', () => this.openStagesModal());

    bottomBar.append(this.undoBtn, this.hintBtn, recenterBtn, stagesBtn);
    bottomHud.appendChild(bottomBar);
    this.root.appendChild(bottomHud);

    // Stage Picker sheet
    this.buildStagesModal();
    // Stage Clear overlay
    this.buildWinModal();

    return viewport;
  }

  private createActionButton(
    icon: Parameters<typeof createIcon>[0],
    label: string,
    onClick: () => void
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'action-btn';
    btn.appendChild(createIcon(icon, 18));
    const span = document.createElement('span');
    span.className = 'action-label';
    span.textContent = label;
    btn.appendChild(span);
    btn.addEventListener('click', onClick);
    return btn;
  }

  private buildStagesModal(): void {
    this.stagesBackdrop = document.createElement('div');
    this.stagesBackdrop.className = 'modal-backdrop';
    this.stagesBackdrop.setAttribute('role', 'dialog');
    this.stagesBackdrop.setAttribute('aria-modal', 'true');
    this.stagesBackdrop.setAttribute('aria-hidden', 'true');
    this.stagesBackdrop.setAttribute('aria-label', 'Stages');
    this.stagesBackdrop.addEventListener('click', (e) => {
      if (e.target === this.stagesBackdrop) this.closeStagesModal();
    });

    const panel = document.createElement('div');
    panel.className = 'sheet-panel';

    const header = document.createElement('div');
    header.className = 'sheet-header';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'sheet-title-group';

    const title = document.createElement('h2');
    title.className = 'sheet-title';
    title.textContent = 'Stages';

    this.stagesSubtitleEl = document.createElement('p');
    this.stagesSubtitleEl.className = 'sheet-subtitle';
    titleGroup.append(title, this.stagesSubtitleEl);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-btn';
    closeBtn.setAttribute('aria-label', 'Close stages');
    closeBtn.appendChild(createIcon('close', 18));
    closeBtn.addEventListener('click', () => this.closeStagesModal());

    header.append(titleGroup, closeBtn);

    const body = document.createElement('div');
    body.className = 'sheet-body';

    this.stagesGridEl = document.createElement('div');
    this.stagesGridEl.className = 'stage-grid';

    const endlessBtn = document.createElement('button');
    endlessBtn.type = 'button';
    endlessBtn.className = 'endless-card';
    endlessBtn.addEventListener('click', () => {
      const nextEndless = this.getNextEndlessStageId();
      this.closeStagesModal();
      this.selectStage(nextEndless);
    });

    const endlessLeft = document.createElement('div');
    endlessLeft.className = 'endless-left';

    const endlessIcon = document.createElement('div');
    endlessIcon.className = 'endless-icon';
    endlessIcon.appendChild(createIcon('infinity', 18));

    const endlessText = document.createElement('div');
    this.endlessBtnTitleEl = document.createElement('div');
    this.endlessBtnTitleEl.className = 'stage-card-name';
    this.endlessBtnSubEl = document.createElement('div');
    this.endlessBtnSubEl.className = 'stage-card-meta';
    endlessText.append(this.endlessBtnTitleEl, this.endlessBtnSubEl);

    endlessLeft.append(endlessIcon, endlessText);
    endlessBtn.append(endlessLeft, createIcon('arrowRight', 18));

    body.append(endlessBtn, this.stagesGridEl);
    panel.append(header, body);
    this.stagesBackdrop.appendChild(panel);
    this.root.appendChild(this.stagesBackdrop);
  }

  private buildWinModal(): void {
    this.winBackdrop = document.createElement('div');
    this.winBackdrop.className = 'modal-backdrop is-centered';
    this.winBackdrop.setAttribute('role', 'dialog');
    this.winBackdrop.setAttribute('aria-modal', 'true');
    this.winBackdrop.setAttribute('aria-hidden', 'true');
    this.winBackdrop.setAttribute('aria-label', 'Stage cleared');

    const panel = document.createElement('div');
    panel.className = 'win-panel';

    const header = document.createElement('div');
    header.className = 'win-header';

    const kicker = document.createElement('div');
    kicker.className = 'win-kicker';
    kicker.textContent = 'Stage cleared';

    this.winTitleEl = document.createElement('h2');
    this.winTitleEl.className = 'win-title';
    header.append(kicker, this.winTitleEl);

    const stats = document.createElement('div');
    stats.className = 'win-stats';

    const makeStat = (label: string): [HTMLDivElement, HTMLSpanElement] => {
      const box = document.createElement('div');
      box.className = 'stat-box';
      const lbl = document.createElement('span');
      lbl.className = 'stat-label';
      lbl.textContent = label;
      const val = document.createElement('span');
      val.className = 'stat-value';
      box.append(lbl, val);
      return [box, val];
    };

    const [movesBox, movesVal] = makeStat('Moves');
    const [bestBox, bestVal] = makeStat('Best');
    const [streakBox, streakVal] = makeStat('Streak');
    this.winMovesEl = movesVal;
    this.winBestEl = bestVal;
    this.winStreakEl = streakVal;
    stats.append(movesBox, bestBox, streakBox);

    const actions = document.createElement('div');
    actions.className = 'win-actions';

    const replayBtn = document.createElement('button');
    replayBtn.type = 'button';
    replayBtn.className = 'btn-secondary';
    replayBtn.textContent = 'Replay';
    replayBtn.addEventListener('click', () => {
      this.closeWinModal();
      this.handleReset();
    });

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'btn-primary';
    const nextLabel = document.createElement('span');
    nextLabel.textContent = 'Next stage';
    nextBtn.append(nextLabel, createIcon('arrowRight', 16));
    nextBtn.addEventListener('click', () => {
      const nextId = this.engine.getStage().id + 1;
      this.closeWinModal();
      this.selectStage(nextId);
    });

    actions.append(replayBtn, nextBtn);
    panel.append(header, stats, actions);
    this.winBackdrop.appendChild(panel);
    this.root.appendChild(this.winBackdrop);
  }

  private getNextEndlessStageId(): number {
    const completedEndless = this.save.completedStages.filter(
      (id) => id > HANDCRAFTED_STAGE_COUNT
    );
    const highest =
      completedEndless.length > 0 ? Math.max(...completedEndless) : HANDCRAFTED_STAGE_COUNT;
    return highest + 1;
  }

  private dismissGestureCue(): void {
    if (this.cueDismissed) return;
    this.cueDismissed = true;
    this.gestureCueEl.classList.add('is-hidden');
  }

  private handleArrowTap(arrowId: number): void {
    const outcome = this.engine.tapArrow(arrowId);
    if (outcome.kind === 'missing') return;

    this.dismissGestureCue();

    if (outcome.kind === 'blocked') {
      this.haptics.arrowBlocked();
      this.scene3d.animateArrowBlocked(outcome.arrow.id, outcome.hitCell, outcome.freeSteps);
      this.saveActiveRun();
      this.syncHud();
      return;
    }

    // Clearable arrow slithers off the cube
    this.scene3d.animateArrowClear(outcome.arrow.id);
    this.scene3d.setHintArrow(this.engine.getSnapshot().hintArrowId);

    if (outcome.stageCleared) {
      this.haptics.stageWin();
      this.scene3d.spawnStageClearBurst();
      const snap = this.engine.getSnapshot();
      this.save = recordStageCompletion(this.save, snap.stageId, snap.moves);
      persistSaveData(this.save);
      this.syncHud();

      if (this.winTimerId !== null) window.clearTimeout(this.winTimerId);
      this.winTimerId = window.setTimeout(() => {
        this.winTimerId = null;
        this.openWinModal();
      }, 540);
    } else {
      this.haptics.arrowClear();
      this.saveActiveRun();
      this.syncHud();
    }
  }

  private handleUndo(): void {
    const restored = this.engine.undo();
    if (!restored) return;
    this.haptics.uiTap();
    this.scene3d.restoreArrow(restored);
    this.scene3d.setHintArrow(null);
    this.saveActiveRun();
    this.syncHud();
  }

  private handleHint(): void {
    const hinted = this.engine.getHint();
    if (!hinted) return;
    this.haptics.uiTap();
    this.scene3d.setHintArrow(hinted.id);
    this.syncHud();
  }

  private handleRecenter(): void {
    this.haptics.uiTap();
    this.scene3d.recenterCamera();
  }

  private handleReset(): void {
    if (this.winTimerId !== null) {
      window.clearTimeout(this.winTimerId);
      this.winTimerId = null;
    }
    this.haptics.uiTap();
    const stage = this.engine.resetStage();
    this.scene3d.loadBoard(stage.gridSize, this.engine.getActiveArrows(), true);
    this.saveActiveRun();
    this.syncHud();
  }

  private handleToggleHaptics(): void {
    const next = !this.haptics.isEnabled();
    this.haptics.setEnabled(next);
    if (next) this.haptics.uiTap();
    this.save = { ...this.save, hapticsEnabled: next };
    persistSaveData(this.save);
    this.syncHud();
  }

  private selectStage(stageId: number): void {
    if (this.winTimerId !== null) {
      window.clearTimeout(this.winTimerId);
      this.winTimerId = null;
    }
    this.haptics.uiTap();
    const stage = this.engine.loadStage(stageId);
    this.scene3d.loadBoard(stage.gridSize, this.engine.getActiveArrows(), true);
    this.save = {
      ...this.save,
      currentStageId: stageId,
      activeRun: null,
    };
    persistSaveData(this.save);
    this.syncHud();
  }

  private saveActiveRun(): void {
    const run = this.engine.exportRunState();
    this.save = {
      ...this.save,
      currentStageId: run.stageId,
      activeRun: run.removedArrowIds.length > 0 ? run : null,
    };
    persistSaveData(this.save);
  }

  private syncHud(): void {
    const snap = this.engine.getSnapshot();
    const prefix = snap.isEndless ? '' : `Stage ${snap.stageId} · `;
    this.stageTitleEl.textContent = `${prefix}${snap.stageName}`;

    this.remainingEl.textContent = `${snap.remainingArrows} left`;
    this.remainingEl.dataset['remaining'] = String(snap.remainingArrows);

    const moveWord = snap.moves === 1 ? 'move' : 'moves';
    this.movesEl.textContent = `${snap.moves} ${moveWord}`;
    this.movesEl.dataset['moves'] = String(snap.moves);

    if (snap.clashes > 0) {
      const clashWord = snap.clashes === 1 ? 'clash' : 'clashes';
      this.clashesSepEl.textContent = '·';
      this.clashesEl.textContent = `${snap.clashes} ${clashWord}`;
      this.clashesSepEl.style.display = '';
      this.clashesEl.style.display = '';
    } else {
      this.clashesSepEl.textContent = '';
      this.clashesEl.textContent = '';
      this.clashesSepEl.style.display = 'none';
      this.clashesEl.style.display = 'none';
    }

    const clearedRatio =
      snap.totalArrows > 0 ? (snap.totalArrows - snap.remainingArrows) / snap.totalArrows : 0;
    this.progressFillEl.style.transform = `scaleX(${Math.max(0, Math.min(1, clearedRatio))})`;

    this.undoBtn.disabled = !snap.canUndo || snap.cleared;
    this.hintBtn.disabled = snap.cleared;
    this.hintBtn.classList.toggle('is-highlighted', snap.hintArrowId !== null);

    // Update haptics button icon cleanly
    const hapticsOn = this.haptics.isEnabled();
    this.hapticsBtn.replaceChildren(createIcon(hapticsOn ? 'hapticsOn' : 'hapticsOff', 18));
    this.hapticsBtn.setAttribute('aria-label', hapticsOn ? 'Disable haptics' : 'Enable haptics');
    this.hapticsBtn.title = hapticsOn ? 'Haptics on' : 'Haptics off';
    this.hapticsBtn.classList.toggle('is-active', hapticsOn);
  }

  private openStagesModal(): void {
    this.haptics.uiTap();
    const completedSet = new Set(this.save.completedStages);
    const completedHandcrafted = this.save.completedStages.filter(
      (id) => id <= HANDCRAFTED_STAGE_COUNT
    ).length;

    this.stagesSubtitleEl.textContent = `${completedHandcrafted} of ${HANDCRAFTED_STAGE_COUNT} handcrafted cleared`;

    const currentId = this.engine.getStage().id;
    const stages = listHandcraftedStages();
    const fragment = document.createDocumentFragment();

    for (const meta of stages) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'stage-card';
      if (meta.id === currentId) card.classList.add('is-current');

      const top = document.createElement('div');
      top.className = 'stage-card-top';

      const num = document.createElement('span');
      num.className = 'stage-num';
      num.textContent = `Stage ${meta.id}`;
      top.appendChild(num);

      if (completedSet.has(meta.id)) {
        const badge = document.createElement('span');
        badge.className = 'stage-done-mark';
        badge.setAttribute('aria-label', 'Cleared');
        badge.appendChild(createIcon('check', 12));
        top.appendChild(badge);
      }

      const name = document.createElement('div');
      name.className = 'stage-card-name';
      name.textContent = meta.name;

      const best = this.save.bestMovesByStage[meta.id];
      const info = document.createElement('div');
      info.className = 'stage-card-meta';
      info.textContent =
        best !== undefined ? `${meta.arrowCount} arrows · Best ${best}` : `${meta.arrowCount} arrows`;

      card.append(top, name, info);
      card.addEventListener('click', () => {
        this.closeStagesModal();
        this.selectStage(meta.id);
      });
      fragment.appendChild(card);
    }

    this.stagesGridEl.replaceChildren(fragment);

    const nextEndless = this.getNextEndlessStageId();
    const endlessNumber = nextEndless - HANDCRAFTED_STAGE_COUNT;
    this.endlessBtnTitleEl.textContent = `Endless #${endlessNumber}`;
    this.endlessBtnSubEl.textContent = 'Seeded multi-face arrow cubes with guaranteed solutions';

    this.stagesBackdrop.classList.add('is-open');
    this.stagesBackdrop.setAttribute('aria-hidden', 'false');
    this.scene3d.setPaused(true);
  }

  private closeStagesModal(): void {
    this.stagesBackdrop.classList.remove('is-open');
    this.stagesBackdrop.setAttribute('aria-hidden', 'true');
    this.scene3d.setPaused(false);
  }

  private openWinModal(): void {
    const snap = this.engine.getSnapshot();
    const best = this.save.bestMovesByStage[snap.stageId] ?? snap.moves;
    this.winTitleEl.textContent = snap.isEndless
      ? snap.stageName
      : `Stage ${snap.stageId} · ${snap.stageName}`;
    this.winMovesEl.textContent = String(snap.moves);
    this.winBestEl.textContent = String(best);
    this.winStreakEl.textContent = String(this.save.streak);
    this.winBackdrop.classList.add('is-open');
    this.winBackdrop.setAttribute('aria-hidden', 'false');
    this.scene3d.setPaused(true);
  }

  private closeWinModal(): void {
    this.winBackdrop.classList.remove('is-open');
    this.winBackdrop.setAttribute('aria-hidden', 'true');
    this.scene3d.setPaused(false);
  }

  private registerServiceWorker(): void {
    if ('serviceWorker' in navigator && import.meta.env.PROD) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {
          // Non-fatal in unsupported contexts or file:// previews
        });
      });
    }
  }
}

const mount = document.getElementById('app');
if (mount) {
  new CubeAwayApp(mount);
}
