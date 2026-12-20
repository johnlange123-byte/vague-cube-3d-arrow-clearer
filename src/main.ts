import './styles.css';
import { CubeAwayEngine } from './game/engine';
import { HapticsEngine } from './game/haptics';
import { CubeAwayScene3D } from './game/scene3d';
import { HANDCRAFTED_STAGE_COUNT, listHandcraftedStages } from './game/stages';
import { MAX_ERRORS, type SaveData } from './game/types';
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
  private errorPipsEl!: HTMLDivElement;
  private errorPipEls: HTMLSpanElement[] = [];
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

  private failBackdrop!: HTMLDivElement;
  private failSubEl!: HTMLParagraphElement;
  private failRemainingEl!: HTMLSpanElement;
  private failErrorsEl!: HTMLSpanElement;

  private modalTimerId: number | null = null;
  private pipShakeTimerId: number | null = null;
  private cueDismissed = false;

  constructor(root: HTMLElement) {
    this.root = root;
    this.save = loadSaveData();
    this.haptics = new HapticsEngine(this.save.hapticsEnabled, true);

    const urlStage = this.readStageParam();
    const initialStageId = urlStage ?? this.save.currentStageId;
    this.engine = new CubeAwayEngine(initialStageId);

    // Restore an in-progress (or failed) run if it matches the active stage cleanly (and no URL override)
    if (
      urlStage === null &&
      this.save.activeRun &&
      this.save.activeRun.stageId === this.save.currentStageId &&
      (this.save.activeRun.removedArrowIds.length > 0 || this.save.activeRun.errors > 0)
    ) {
      const ok = this.engine.restoreRunState(this.save.activeRun);
      if (ok && this.engine.isCleared()) {
        this.engine.reset();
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

    if (this.engine.isFailed()) {
      this.openFailModal();
    }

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

    this.stageTitleEl = document.createElement('div');
    this.stageTitleEl.className = 'stage-title';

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
    topRow.append(this.stageTitleEl, topActions);

    // Meta row: "N left · M moves" on left, crisp 5-pip tries indicator on right
    const metaRow = document.createElement('div');
    metaRow.className = 'hud-meta-row';

    const meta = document.createElement('div');
    meta.className = 'stage-meta';

    this.remainingEl = document.createElement('span');
    const sep1 = document.createElement('span');
    sep1.className = 'meta-sep';
    sep1.textContent = '·';
    this.movesEl = document.createElement('span');
    meta.append(this.remainingEl, sep1, this.movesEl);

    this.errorPipsEl = document.createElement('div');
    this.errorPipsEl.className = 'error-pips';
    this.errorPipsEl.setAttribute('role', 'status');
    this.errorPipEls = [];
    for (let i = 0; i < MAX_ERRORS; i++) {
      const pip = document.createElement('span');
      pip.className = 'error-pip';
      pip.setAttribute('aria-hidden', 'true');
      this.errorPipsEl.appendChild(pip);
      this.errorPipEls.push(pip);
    }

    metaRow.append(meta, this.errorPipsEl);

    const progressTrack = document.createElement('div');
    progressTrack.className = 'progress-track';
    this.progressFillEl = document.createElement('div');
    this.progressFillEl.className = 'progress-fill';
    this.progressFillEl.style.width = '100%';
    this.progressFillEl.style.transform = 'scaleX(0)';
    progressTrack.appendChild(this.progressFillEl);

    topInner.append(topRow, metaRow, progressTrack);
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

    // Modals
    this.buildStagesModal();
    this.buildWinModal();
    this.buildFailModal();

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
      this.closeStagesModal(true);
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

  private buildFailModal(): void {
    this.failBackdrop = document.createElement('div');
    this.failBackdrop.className = 'modal-backdrop is-centered';
    this.failBackdrop.setAttribute('role', 'dialog');
    this.failBackdrop.setAttribute('aria-modal', 'true');
    this.failBackdrop.setAttribute('aria-hidden', 'true');
    this.failBackdrop.setAttribute('aria-label', 'Out of tries');

    const panel = document.createElement('div');
    panel.className = 'win-panel';

    const header = document.createElement('div');
    header.className = 'win-header';

    const kicker = document.createElement('div');
    kicker.className = 'fail-kicker';
    kicker.textContent = 'Out of tries';

    const title = document.createElement('h2');
    title.className = 'win-title';
    title.textContent = '5 Mistakes — Out of Tries';

    this.failSubEl = document.createElement('p');
    this.failSubEl.className = 'fail-sub';

    header.append(kicker, title, this.failSubEl);

    const stats = document.createElement('div');
    stats.className = 'win-stats is-two-col';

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

    const [remBox, remVal] = makeStat('Arrows left');
    const [errBox, errVal] = makeStat('Mistakes');
    this.failRemainingEl = remVal;
    this.failErrorsEl = errVal;
    stats.append(remBox, errBox);

    const actions = document.createElement('div');
    actions.className = 'win-actions';

    const stagesBtn = document.createElement('button');
    stagesBtn.type = 'button';
    stagesBtn.className = 'btn-secondary';
    stagesBtn.textContent = 'Stages';
    stagesBtn.addEventListener('click', () => {
      this.closeFailModal();
      this.openStagesModal();
    });

    const restartBtn = document.createElement('button');
    restartBtn.type = 'button';
    restartBtn.className = 'btn-primary';
    restartBtn.append(createIcon('reset', 16));
    const restartLabel = document.createElement('span');
    restartLabel.textContent = 'Restart Stage';
    restartBtn.appendChild(restartLabel);
    restartBtn.addEventListener('click', () => {
      this.closeFailModal();
      this.handleReset();
    });

    actions.append(stagesBtn, restartBtn);
    panel.append(header, stats, actions);
    this.failBackdrop.appendChild(panel);
    this.root.appendChild(this.failBackdrop);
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

  private triggerPipBreakFeedback(errorCount: number): void {
    const brokenIndex = MAX_ERRORS - errorCount;
    if (this.pipShakeTimerId !== null) {
      window.clearTimeout(this.pipShakeTimerId);
      this.pipShakeTimerId = null;
    }

    this.errorPipsEl.classList.remove('is-shaking');
    for (const pip of this.errorPipEls) {
      pip.classList.remove('is-breaking');
    }
    // Force reflow so consecutive rapid clashes replay the shake cleanly
    void this.errorPipsEl.offsetWidth;

    this.errorPipsEl.classList.add('is-shaking');
    const brokenPip = this.errorPipEls[brokenIndex];
    if (brokenPip) {
      brokenPip.classList.add('is-breaking');
    }

    this.pipShakeTimerId = window.setTimeout(() => {
      this.pipShakeTimerId = null;
      this.errorPipsEl.classList.remove('is-shaking');
      if (brokenPip) brokenPip.classList.remove('is-breaking');
    }, 360);
  }

  private handleArrowTap(arrowId: number): void {
    const outcome = this.engine.tapArrow(arrowId);
    if (outcome.kind === 'missing' || outcome.kind === 'locked') return;

    this.dismissGestureCue();

    if (outcome.kind === 'blocked') {
      this.haptics.arrowBlocked();
      this.scene3d.animateArrowBlocked(outcome.arrow.id, outcome.hitCell, outcome.freeSteps);
      this.saveActiveRun();
      this.syncHud();
      this.triggerPipBreakFeedback(outcome.errors);

      if (outcome.failed) {
        this.scene3d.setHintArrow(null);
        if (this.modalTimerId !== null) window.clearTimeout(this.modalTimerId);
        this.modalTimerId = window.setTimeout(() => {
          this.modalTimerId = null;
          this.openFailModal();
        }, 420);
      }
      return;
    }

    // Clearable arrow glides off the cube
    this.scene3d.animateArrowClear(outcome.arrow.id);
    this.scene3d.setHintArrow(this.engine.getSnapshot().hintArrowId);

    if (outcome.stageCleared) {
      this.haptics.stageWin();
      this.scene3d.spawnStageClearBurst();
      const snap = this.engine.getSnapshot();
      this.save = recordStageCompletion(this.save, snap.stageId, snap.moves);
      persistSaveData(this.save);
      this.syncHud();

      if (this.modalTimerId !== null) window.clearTimeout(this.modalTimerId);
      this.modalTimerId = window.setTimeout(() => {
        this.modalTimerId = null;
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
    if (this.modalTimerId !== null) {
      window.clearTimeout(this.modalTimerId);
      this.modalTimerId = null;
    }
    this.closeFailModal();
    this.closeWinModal();
    this.haptics.uiTap();
    const stage = this.engine.reset();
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
    if (this.modalTimerId !== null) {
      window.clearTimeout(this.modalTimerId);
      this.modalTimerId = null;
    }
    this.closeFailModal();
    this.closeWinModal();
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
    const hasProgress = run.removedArrowIds.length > 0 || run.errors > 0;
    this.save = {
      ...this.save,
      currentStageId: run.stageId,
      activeRun: hasProgress ? run : null,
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

    const remainingTries = Math.max(0, snap.maxErrors - snap.errors);
    this.errorPipsEl.dataset['errors'] = String(snap.errors);
    this.errorPipsEl.dataset['remainingTries'] = String(remainingTries);
    this.errorPipsEl.setAttribute(
      'aria-label',
      `${remainingTries} of ${snap.maxErrors} tries remaining`
    );
    this.errorPipsEl.classList.toggle('is-danger', remainingTries <= 2);

    for (let i = 0; i < this.errorPipEls.length; i++) {
      const pip = this.errorPipEls[i]!;
      pip.classList.toggle('is-lost', i >= remainingTries);
    }

    const clearedRatio =
      snap.totalArrows > 0 ? (snap.totalArrows - snap.remainingArrows) / snap.totalArrows : 0;
    this.progressFillEl.style.transform = `scaleX(${Math.max(0, Math.min(1, clearedRatio))})`;

    this.undoBtn.disabled = !snap.canUndo || snap.cleared || snap.failed;
    this.hintBtn.disabled = snap.cleared || snap.failed;
    this.hintBtn.classList.toggle('is-highlighted', snap.hintArrowId !== null);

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
        this.closeStagesModal(true);
        this.selectStage(meta.id);
      });
      fragment.appendChild(card);
    }

    this.stagesGridEl.replaceChildren(fragment);

    const nextEndless = this.getNextEndlessStageId();
    const endlessNumber = nextEndless - HANDCRAFTED_STAGE_COUNT;
    this.endlessBtnTitleEl.textContent = `Endless #${endlessNumber}`;
    this.endlessBtnSubEl.textContent = 'Dense 6×6–9×9 seeded strategic cubes';

    this.stagesBackdrop.classList.add('is-open');
    this.stagesBackdrop.setAttribute('aria-hidden', 'false');
    this.scene3d.setPaused(true);
  }

  private closeStagesModal(switchingStage = false): void {
    this.stagesBackdrop.classList.remove('is-open');
    this.stagesBackdrop.setAttribute('aria-hidden', 'true');
    if (!switchingStage && this.engine.isFailed()) {
      this.openFailModal();
      return;
    }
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

  private openFailModal(): void {
    const snap = this.engine.getSnapshot();
    const label = snap.isEndless ? snap.stageName : `Stage ${snap.stageId} · ${snap.stageName}`;
    this.failSubEl.textContent = `${label} — restart fresh to untangle it.`;
    this.failRemainingEl.textContent = String(snap.remainingArrows);
    this.failErrorsEl.textContent = `${snap.errors} / ${snap.maxErrors}`;
    this.failBackdrop.classList.add('is-open');
    this.failBackdrop.setAttribute('aria-hidden', 'false');
    this.scene3d.setPaused(true);
  }

  private closeFailModal(): void {
    this.failBackdrop.classList.remove('is-open');
    this.failBackdrop.setAttribute('aria-hidden', 'true');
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
