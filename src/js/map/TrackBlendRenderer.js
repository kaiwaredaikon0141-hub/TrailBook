/** Blend Track strokes with each other without blending the basemap. */
export default function createTrackBlendRenderer(leaflet, tolerance) {

    if (typeof leaflet.Canvas?.extend !== "function") {
        return leaflet.canvas({ tolerance });
    }

    const TrackBlendCanvas = leaflet.Canvas.extend({
        blendMode: "screen",

        getBlendMode() {
            return this.blendMode;
        },

        setBlendMode(mode) {
            if (!["screen", "multiply"].includes(mode) ||
                mode === this.blendMode) return false;

            this.blendMode = mode;
            if (this._map) {
                this._redrawBounds = null;
                this._redrawRequest = this._redrawRequest ||
                    leaflet.Util.requestAnimFrame(this._redraw, this);
            }
            return true;
        },

        _draw() {
            const context = this._ctx;

            // The first Track keeps its own colour on the transparent surface.
            // Later strokes darken only pixels that are already occupied.
            context.save();
            if (this.blendMode === "multiply") {
                context.globalCompositeOperation = "multiply";
            }
            try {
                leaflet.Canvas.prototype._draw.call(this);
            } finally {
                context.restore();
            }
            if (this._container.style.filter) this._container.style.filter = "";
        },

        _fillStroke(context, layer) {
            if (!layer.options.trackBlend) {
                context.save();
                context.globalCompositeOperation = "source-over";
                try {
                    leaflet.Canvas.prototype._fillStroke.call(this, context, layer);
                } finally {
                    context.restore();
                }
                return;
            }

            if (this.blendMode === "multiply") {
                leaflet.Canvas.prototype._fillStroke.call(this, context, layer);
                return;
            }

            context.save();
            context.globalCompositeOperation = "screen";
            try {
                leaflet.Canvas.prototype._fillStroke.call(this, context, layer);
            } finally {
                context.restore();
            }
        },

        _updatePoly(layer, closed) {
            const colors = layer.options.trackDayNightColors;

            if (!this._drawing || !Array.isArray(colors) ||
                colors.length < 2) {
                leaflet.Canvas.prototype._updatePoly.call(this, layer, closed);
                return;
            }

            const rings = layer._rings;
            if (layer._trackDayNightRings !== rings) {
                const lookup = new WeakMap();

                rings.forEach(ring => ring.forEach((point, index) => {
                    const color = colors[index];
                    if (color) lookup.set(point, color);
                }));
                layer._trackDayNightRings = rings;
                layer._trackDayNightLookup = lookup;
            }

            const context = this._ctx;
            const options = layer.options;
            const lookup = layer._trackDayNightLookup;

            context.save();
            context.globalCompositeOperation = options.trackBlend
                ? this.blendMode
                : "source-over";
            context.globalAlpha = options.opacity;
            context.lineWidth = options.weight;
            context.lineCap = options.lineCap;
            context.lineJoin = options.lineJoin;
            context.setLineDash?.(options._dashArray || []);

            try {
                layer._parts.forEach(part => {
                    let previousColor = lookup.get(part[0]) || colors[0];
                    let runStart = 0;

                    for (let index = 1; index < part.length; index += 1) {
                        const start = part[index - 1];
                        const end = part[index];
                        const nextColor = lookup.get(end) || previousColor;

                        if (nextColor === previousColor) continue;

                        if (runStart < index - 1) {
                            context.beginPath();
                            context.moveTo(part[runStart].x, part[runStart].y);
                            for (let pointIndex = runStart + 1;
                                pointIndex < index; pointIndex += 1) {
                                context.lineTo(part[pointIndex].x,
                                    part[pointIndex].y);
                            }
                            context.strokeStyle = previousColor;
                            context.stroke();
                        }

                        const gradient = context.createLinearGradient(
                            start.x, start.y, end.x, end.y
                        );
                        gradient.addColorStop(0, previousColor);
                        gradient.addColorStop(1, nextColor);
                        context.beginPath();
                        context.moveTo(start.x, start.y);
                        context.lineTo(end.x, end.y);
                        context.strokeStyle = gradient;
                        context.stroke();
                        previousColor = nextColor;
                        runStart = index;
                    }

                    if (runStart < part.length - 1) {
                        context.beginPath();
                        context.moveTo(part[runStart].x, part[runStart].y);
                        for (let index = runStart + 1;
                            index < part.length; index += 1) {
                            context.lineTo(part[index].x, part[index].y);
                        }
                        context.strokeStyle = previousColor;
                        context.stroke();
                    }
                });
            } finally {
                context.restore();
            }
        }
    });

    return new TrackBlendCanvas({ tolerance });
}
