import type { Scene } from "./model";

export interface ObserverRenderer {
  readonly kind: "webgl" | "canvas2d";
  mount(host: HTMLElement): Promise<void>;
  resize(width: number, height: number): void;
  draw(scene: Scene): void;
  destroy(): void;
}
