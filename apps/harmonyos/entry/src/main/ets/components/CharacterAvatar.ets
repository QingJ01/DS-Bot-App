import { LengthMetricsUnit } from '@kit.ArkUI';
import { shapeFor, inkFor } from '../relay/Characters';
import type { Character, BotLook } from '../relay/Characters';

// Original DS Bot artwork and palette shared with Android BotAvatar.tsx.
@Component
export struct CharacterAvatar {
  @Prop @Watch('redraw') look: BotLook = {};
  @Prop @Watch('redraw') botId: string = '';
  @Prop @Watch('redraw') edge: number = 40;
  @Prop @Watch('redraw') dark: boolean = false;
  @Prop main: boolean = false;
  private settings: RenderingContextSettings = new RenderingContextSettings(true);
  private context: CanvasRenderingContext2D = new CanvasRenderingContext2D(this.settings, LengthMetricsUnit.PX);
  private ready: boolean = false;

  private redraw(): void {
    if (this.ready) this.paint(shapeFor(this.look, this.botId), inkFor(this.look, this.botId, '', this.dark));
  }

  private paint(character: Character, ink: string): void {
    const context = this.context;
    // Layout uses vp; Canvas and every Path2D use physical pixels. Convert once
    // so the shared 100-unit viewBox occupies the full avatar at any density.
    const pixels = this.getUIContext().vp2px(this.edge);
    context.clearRect(0, 0, pixels, pixels);
    context.save();
    context.scale(pixels / 100, pixels / 100);
    context.globalCompositeOperation = 'source-over';
    if (this.look.color === 'aurora') {
      const gradient = context.createLinearGradient(18, 10, 78, 92);
      gradient.addColorStop(0, '#A4FFB0');
      gradient.addColorStop(0.42, '#00F0E4');
      gradient.addColorStop(1, '#2E9EF7');
      context.fillStyle = gradient;
    } else {
      context.fillStyle = ink;
    }
    context.fill(new Path2D(character.body, LengthMetricsUnit.PX), 'evenodd');
    if (character.paints) {
      for (const paint of character.paints) {
        context.globalAlpha = Number(paint[2] ?? 1);
        context.fillStyle = String(paint[1]);
        context.fill(new Path2D(String(paint[0]), LengthMetricsUnit.PX), 'evenodd');
      }
    }
    context.globalAlpha = 0.14;
    context.fillStyle = '#000000';
    context.fill(new Path2D(character.shade, LengthMetricsUnit.PX), 'evenodd');
    context.globalAlpha = 0.16;
    context.fillStyle = '#ffffff';
    context.fill(new Path2D(character.light, LengthMetricsUnit.PX), 'evenodd');
    context.globalAlpha = 1;
    // Apply the eye mask after all paint layers, matching Android's SVG mask.
    context.globalCompositeOperation = 'destination-out';
    for (const eye of character.eyes) {
      context.save();
      context.translate(eye[0], eye[1]);
      context.rotate((eye[4] ?? 0) * Math.PI / 180);
      context.fillStyle = '#000000';
      context.beginPath();
      context.roundRect(-eye[2] / 2, -eye[3] / 2, eye[2], eye[3], eye[2] / 2);
      context.fill();
      context.restore();
    }
    context.restore();
  }

  build() {
    Canvas(this.context).width(this.edge).height(this.edge)
      .onReady(() => { this.ready = true; this.redraw(); })
      .onDisAppear(() => { this.ready = false; })
  }
}
