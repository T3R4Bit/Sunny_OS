import type { Scene } from "./model";
import type { ObserverRenderer } from "./renderer";

/** Canvas2D renderer for the Pi: one canvas, device pixel ratio capped at 1. */
export class CanvasRenderer implements ObserverRenderer {
  readonly kind = "canvas2d" as const;
  private canvas = document.createElement("canvas");
  private context: CanvasRenderingContext2D | null = null;
  private width = 0;
  private height = 0;

  async mount(host: HTMLElement): Promise<void> {
    this.context = this.canvas.getContext("2d");
    if (!this.context) throw new Error("Canvas2D is not available");
    host.appendChild(this.canvas);
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.canvas.width = width;
    this.canvas.height = height;
  }

  draw(scene: Scene): void {
    const c = this.context;
    if (!c) return;
    c.clearRect(0, 0, this.width, this.height);
    for (const shape of scene.shapes) {
      c.globalAlpha = Math.max(0, Math.min(1, shape.alpha));
      c.beginPath();
      switch (shape.kind) {
        case "arc":
          c.arc(shape.x, shape.y, shape.r, shape.from, shape.to);
          c.strokeStyle = shape.color;
          c.lineWidth = shape.width;
          c.stroke();
          break;
        case "dot":
          c.arc(shape.x, shape.y, shape.r, 0, Math.PI * 2);
          c.fillStyle = shape.color;
          c.fill();
          break;
        case "line":
          c.moveTo(shape.x1, shape.y1);
          c.lineTo(shape.x2, shape.y2);
          c.strokeStyle = shape.color;
          c.lineWidth = shape.width;
          c.stroke();
          break;
        case "poly": {
          const p = shape.points;
          c.moveTo(p[0]!, p[1]!);
          for (let i = 2; i < p.length; i += 2) c.lineTo(p[i]!, p[i + 1]!);
          c.closePath();
          if (shape.fill) {
            c.fillStyle = shape.color;
            c.fill();
          } else {
            c.strokeStyle = shape.color;
            c.lineWidth = shape.width;
            c.stroke();
          }
          break;
        }
      }
    }
    c.globalAlpha = 1;
  }

  destroy(): void {
    this.canvas.remove();
    this.canvas.width = this.canvas.height = 0;
    this.context = null;
  }
}
