import { LengthMetricsUnit } from '@kit.ArkUI';

// Feather-style 24-unit line icons, drawn with stroked Path2D (no external images
// and no text/emoji glyphs). Shared by the floating circular header buttons.
function iconPaths(name: string): string[] {
  if (name === 'settings') {
    return [
      'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z',
      'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z',
    ];
  }
  if (name === 'search') {
    return [
      'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
      'M21 21l-4.35-4.35',
    ];
  }
  if (name === 'plus') {
    return ['M12 5v14', 'M5 12h14'];
  }
  return [];
}

@Component
export struct AppIcon {
  @Prop @Watch('redraw') iconName: string = '';
  @Prop @Watch('redraw') edge: number = 24;
  @Prop @Watch('redraw') ink: string = '#141414';
  @Prop @Watch('redraw') strokeWidth: number = 2;
  private settings: RenderingContextSettings = new RenderingContextSettings(true);
  private context: CanvasRenderingContext2D = new CanvasRenderingContext2D(this.settings, LengthMetricsUnit.PX);
  private ready: boolean = false;

  private redraw(): void {
    if (this.ready) this.paint();
  }

  private paint(): void {
    const context = this.context;
    const pixels = this.getUIContext().vp2px(this.edge);
    context.clearRect(0, 0, pixels, pixels);
    context.save();
    context.scale(pixels / 24, pixels / 24);
    context.strokeStyle = this.ink;
    context.lineWidth = this.strokeWidth;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    for (const path of iconPaths(this.iconName)) {
      context.stroke(new Path2D(path, LengthMetricsUnit.PX));
    }
    context.restore();
  }

  build() {
    Canvas(this.context).width(this.edge).height(this.edge)
      .onReady(() => { this.ready = true; this.redraw(); })
      .onDisAppear(() => { this.ready = false; })
  }
}

/** Android's floating IconButton: a circular surface with a 1px line border and a centred line icon. */
@Component
export struct AppIconButton {
  @Prop iconName: string = '';
  @Prop caption: string = '';
  @Prop edge: number = 44;
  @Prop glyphSize: number = 21;
  @Prop fillColor: string = '#ffffff';
  @Prop lineColor: string = '#1f141414';
  @Prop ink: string = '#141414';
  onTap: () => void = () => {};
  build() {
    Stack({ alignContent: Alignment.Center }) {
      AppIcon({ iconName: this.iconName, edge: this.glyphSize, ink: this.ink })
    }
    .width(this.edge).height(this.edge)
    .backgroundColor(this.fillColor)
    .borderRadius(this.edge / 2)
    .border({ width: 1, color: this.lineColor })
    .accessibilityText(this.caption)
    .onClick(() => { this.onTap(); })
  }
}
