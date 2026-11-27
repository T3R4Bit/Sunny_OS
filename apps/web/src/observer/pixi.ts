// Core's CSP forbids eval; this swaps Pixi's generated functions for plain ones.
import "pixi.js/unsafe-eval";
import { Application, Graphics } from "pixi.js";
import type { Scene } from "./model";
import type { ObserverRenderer } from "./renderer";

/** WebGL renderer. Frames are driven by the caller, so Pixi's own ticker is off. */
export class PixiRenderer implements ObserverRenderer {
  readonly kind = "webgl" as const;
  private app: Application | null = null;
  private graphics = new Graphics();

  async mount(host: HTMLElement): Promise<void> {
    const app = new Application();
    await app.init({
      preference: "webgl",
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoStart: false,
    });
    app.stage.addChild(this.graphics);
    host.appendChild(app.canvas);
    this.app = app;
  }

  resize(width: number, height: number): void {
    this.app?.renderer.resize(width, height);
  }

  draw(scene: Scene): void {
    if (!this.app) return;
    const g = this.graphics;
    g.clear();
    for (const shape of scene.shapes) {
      const alpha = Math.max(0, Math.min(1, shape.alpha));
      g.beginPath();
      switch (shape.kind) {
        case "arc":
          g.moveTo(
            shape.x + Math.cos(shape.from) * shape.r,
            shape.y + Math.sin(shape.from) * shape.r,
          );
          g.arc(shape.x, shape.y, shape.r, shape.from, shape.to);
          g.stroke({ width: shape.width, color: shape.color, alpha });
          break;
        case "dot":
          g.circle(shape.x, shape.y, shape.r);
          g.fill({ color: shape.color, alpha });
          break;
        case "line":
          g.moveTo(shape.x1, shape.y1);
          g.lineTo(shape.x2, shape.y2);
          g.stroke({ width: shape.width, color: shape.color, alpha });
          break;
        case "poly":
          g.poly(shape.points);
          if (shape.fill) g.fill({ color: shape.color, alpha });
          else g.stroke({ width: shape.width, color: shape.color, alpha });
          break;
      }
    }
    this.app.render();
  }

  destroy(): void {
    this.app?.destroy({ removeView: true }, { children: true });
    this.app = null;
  }
}
