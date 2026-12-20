/**
 * Silent tactile feedback controller (zero audio anywhere in the app).
 * Uses the Web Vibration API where supported, with an optional iOS 18+ Safari
 * `<input type="checkbox" switch>` tap fallback.
 */
export class HapticsEngine {
  private enabled: boolean;
  private iosFallbackEnabled: boolean;
  private iosSwitchLabel: HTMLLabelElement | null = null;

  constructor(enabled = true, iosFallbackEnabled = true) {
    this.enabled = enabled;
    this.iosFallbackEnabled = iosFallbackEnabled;
  }

  isSupported(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled && this.isSupported()) {
      try {
        navigator.vibrate(0);
      } catch {
        // Ignore gesture/permission restrictions cleanly.
      }
    }
  }

  private ensureIosSwitchTrigger(): HTMLLabelElement | null {
    if (typeof document === 'undefined' || !document.body) return null;
    if (this.iosSwitchLabel && document.body.contains(this.iosSwitchLabel)) {
      return this.iosSwitchLabel;
    }

    const id = 'vc3ac-ios-haptic-switch';
    const existingInput = document.getElementById(id);
    if (existingInput) {
      const existingLabel = document.querySelector<HTMLLabelElement>(`label[for="${id}"]`);
      if (existingLabel) {
        this.iosSwitchLabel = existingLabel;
        return existingLabel;
      }
    }

    const wrap = document.createElement('div');
    wrap.setAttribute('aria-hidden', 'true');
    wrap.style.cssText =
      'position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;left:-9999px;top:0;';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = id;
    input.tabIndex = -1;
    input.setAttribute('switch', '');
    input.setAttribute('aria-hidden', 'true');

    const label = document.createElement('label');
    label.htmlFor = id;
    label.setAttribute('aria-hidden', 'true');

    wrap.appendChild(input);
    wrap.appendChild(label);
    document.body.appendChild(wrap);
    this.iosSwitchLabel = label;
    return label;
  }

  private pulse(pattern: number | number[], allowIosFallback: boolean): void {
    if (!this.enabled) return;
    if (this.isSupported()) {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore browser gesture restrictions cleanly.
      }
      return;
    }
    if (allowIosFallback && this.iosFallbackEnabled) {
      try {
        this.ensureIosSwitchTrigger()?.click();
      } catch {
        // Ignore unsupported browsers cleanly.
      }
    }
  }

  /** Crisp light tick when an arrow slithers clear off the cube. */
  arrowClear(): void {
    this.pulse(11, true);
  }

  /** Short double-thud when an arrow clashes against a blocker. */
  arrowBlocked(): void {
    this.pulse([16, 26, 18], true);
  }

  /** Gentle single click for UI actions (undo, hint, recenter). */
  uiTap(): void {
    this.pulse(8, true);
  }

  /** Celebratory triple pulse on stage completion. */
  stageWin(): void {
    this.pulse([18, 36, 20, 36, 44], false);
  }
}
