/**
 * Calculates normal track styles from configuration and the current zoom.
 * This service has no knowledge of paths, folders, UI state, or Leaflet.
 */
const DEFAULT_NORMAL_OPACITY = 0.55;

export default class TrackStyleService {

    constructor(config = {}, { desktop = false } = {}) {

        this.config = config;
        const normalOpacity = this.getOpacity(config.lineOpacity,
            DEFAULT_NORMAL_OPACITY);
        this.normalOpacity = desktop
            ? this.getOpacity(config.desktopLineOpacity, normalOpacity)
            : normalOpacity;
    }

    getZoomBucket(zoomLevel) {

        const zoom = Number.isFinite(zoomLevel)
            ? zoomLevel
            : this.getFallbackZoom();
        const buckets = Array.isArray(this.config.zoomBuckets)
            ? this.config.zoomBuckets
            : [];
        const rangedBuckets = buckets
            .filter(bucket => (
                Number.isFinite(bucket?.minZoom)
                && this.isValidWeight(bucket?.weight)
            ))
            .sort((left, right) => right.minZoom - left.minZoom);
        const matchedBucket = rangedBuckets.find(
            bucket => zoom >= bucket.minZoom
        );

        if (matchedBucket) {
            return this.createBucketResult(matchedBucket);
        }

        const fallbackBucket = buckets.find(bucket => (
            bucket?.minZoom == null
            && this.isValidWeight(bucket?.weight)
        ));

        if (fallbackBucket) {
            return this.createBucketResult(fallbackBucket);
        }

        return {
            name: "fallback",
            weight: this.getFallbackWeight()
        };
    }

    getNormalWeight(zoomLevel) {

        return this.getZoomBucket(zoomLevel).weight;
    }

    getNormalStyle({ color, zoomLevel } = {}) {

        const fallbackColor = typeof this.config.lineColor === "string"
            ? this.config.lineColor
            : "#e53935";
        const resolvedColor = typeof color === "string" && color.length > 0
            ? color
            : fallbackColor;
        return {
            color: resolvedColor,
            lineColor: resolvedColor,
            weight: this.getNormalWeight(zoomLevel),
            opacity: this.normalOpacity
        };
    }

    getSelectedMainStyle({ color, zoomLevel } = {}) {

        const normalStyle = this.getNormalStyle({ color, zoomLevel });

        return {
            ...normalStyle,
            weight: normalStyle.weight + this.getPositiveNumber(
                this.config.selectedWeightOffset,
                3
            ),
            opacity: this.getOpacity(this.config.selectedOpacity, 1)
        };
    }

    getSelectedOutlineStyle({ color, zoomLevel } = {}) {

        const selectedStyle = this.getSelectedMainStyle({ color, zoomLevel });
        const outlineColor = this.getOutlineColor(selectedStyle.color);

        return {
            color: outlineColor,
            lineColor: outlineColor,
            weight: selectedStyle.weight + this.getPositiveNumber(
                this.config.outlineWeightOffset,
                2
            ),
            opacity: this.getOpacity(this.config.outlineOpacity, 0.95),
            interactive: false
        };
    }

    getOutlineColor(color) {

        const match = /^#([0-9a-f]{6})$/i.exec(color || "");

        if (!match) {
            return this.getConfiguredColor(
                this.config.outlineLightColor,
                "#ffffff"
            );
        }

        const value = Number.parseInt(match[1], 16);
        const red = (value >> 16) & 255;
        const green = (value >> 8) & 255;
        const blue = value & 255;
        const luminance = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;

        return luminance >= 0.6
            ? this.getConfiguredColor(
                this.config.outlineDarkColor,
                "#263238"
            )
            : this.getConfiguredColor(
                this.config.outlineLightColor,
                "#ffffff"
            );
    }

    createBucketResult(bucket) {

        return {
            name: typeof bucket.name === "string" && bucket.name.length > 0
                ? bucket.name
                : "unnamed",
            weight: bucket.weight
        };
    }

    getFallbackZoom() {

        return Number.isFinite(this.config.fallbackZoom)
            ? this.config.fallbackZoom
            : 0;
    }

    getFallbackWeight() {

        if (this.isValidWeight(this.config.fallbackWeight)) {
            return this.config.fallbackWeight;
        }

        if (this.isValidWeight(this.config.lineWeight)) {
            return this.config.lineWeight;
        }

        return 1;
    }

    isValidWeight(weight) {

        return Number.isFinite(weight) && weight > 0;
    }

    getPositiveNumber(value, fallback) {

        return Number.isFinite(value) && value > 0 ? value : fallback;
    }

    getOpacity(value, fallback) {

        return Number.isFinite(value) && value >= 0 && value <= 1
            ? value
            : fallback;
    }

    getConfiguredColor(value, fallback) {

        return typeof value === "string" && value.length > 0
            ? value
            : fallback;
    }
}
