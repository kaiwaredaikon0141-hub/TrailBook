/** Blend Track strokes with each other without blending the basemap. */
export default function createTrackBlendRenderer(leaflet, tolerance) {

    if (typeof leaflet.Canvas?.extend !== "function") {
        return leaflet.canvas({ tolerance });
    }

    const invertedColors = new Map();
    const invertedStyles = new WeakMap();
    let colorContext;

    function invertColor(color) {
        if (invertedColors.has(color)) return invertedColors.get(color);

        if (!colorContext) {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            colorContext = canvas.getContext("2d", { willReadFrequently: true });
        }
        // Normalize CSS colors once, not by reading the Track canvas per frame.
        colorContext.clearRect(0, 0, 1, 1);
        colorContext.fillStyle = "#000000";
        colorContext.fillStyle = color;
        colorContext.fillRect(0, 0, 1, 1);
        const [red, green, blue, alpha] = colorContext.getImageData(0, 0, 1, 1).data;
        const inverted = `rgba(${255 - red}, ${255 - green}, ${255 - blue}, ${alpha / 255})`;
        if (invertedColors.size >= 256) invertedColors.clear();
        invertedColors.set(color, inverted);
        return inverted;
    }

    function darkPresentation(layer) {
        const options = layer.options;
        let cached = invertedStyles.get(options);
        if (!cached || cached.color !== options.color ||
            cached.fillColor !== options.fillColor) {
            // Inherit live weight/opacity/dash state without mutating model styles.
            const presentation = Object.create(options);
            presentation.color = invertColor(options.color);
            presentation.fillColor = invertColor(options.fillColor || options.color);
            cached = { color: options.color, fillColor: options.fillColor,
                layer: { options: presentation } };
            invertedStyles.set(options, cached);
        }
        return cached.layer;
    }

    function timeColor(color, blendMode) {

        if (blendMode !== "multiply") return color;

        const match = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(color);
        if (!match) return color;

        return `rgb(${255 - Number(match[1])}, ${255 - Number(match[2])}, ` +
            `${255 - Number(match[3])})`;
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
            leaflet.Canvas.prototype._draw.call(this);
            // multiply(a,b) = invert(screen(invert(a),invert(b))).
            // Invert this transparent Track surface once, never the basemap.
            // Commit the filter with the redraw to avoid a mode-switch flash.
            const filter = this.blendMode === "multiply" ? "invert(1)" : "";
            if (this._container.style.filter !== filter) {
                this._container.style.filter = filter;
            }
        },

        _fillStroke(context, layer) {
            const presentation = this.blendMode === "multiply"
                ? darkPresentation(layer) : layer;
            if (!layer.options.trackBlend) {
                leaflet.Canvas.prototype._fillStroke.call(this, context, presentation);
                return;
            }

            context.save();
            context.globalCompositeOperation = "screen";
            try {
                leaflet.Canvas.prototype._fillStroke.call(this, context, presentation);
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
                ? "screen"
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
                            context.strokeStyle = timeColor(previousColor,
                                this.blendMode);
                            context.stroke();
                        }

                        const gradient = context.createLinearGradient(
                            start.x, start.y, end.x, end.y
                        );
                        gradient.addColorStop(0, timeColor(previousColor,
                            this.blendMode));
                        gradient.addColorStop(1, timeColor(nextColor,
                            this.blendMode));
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
                        context.strokeStyle = timeColor(previousColor,
                            this.blendMode);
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
