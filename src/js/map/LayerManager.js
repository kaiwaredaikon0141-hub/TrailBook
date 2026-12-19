const FIT_PADDING = [20, 20];
const UNFOCUSED_OPACITY = 0.1;
import { resolveTrackDayNightColors } from "./TrackDayNightColors.js";

/**
 * Manages independent Track and Waypoint layers for displayed GPX files.
 */
export default class LayerManager {

    constructor(map, mapConfig, options = {}) {

        this.map = map;
        this.mapConfig = mapConfig;
        this.trackRenderer = options.trackRenderer || null;
        this.onTrackClick = options.onTrackClick || null;
        this.onTrackPresentationChange = options.onTrackPresentationChange;
        this.layers = new Map();
        this.suppressedTrackPaths = new Set();
        this.timeHiddenTrackPaths = new Set();
        this.selectedPath = null;
        this.focusedPath = null;
        this.trackDayNightEnabled = false;
    }

    displayGPX(path, result, style, options = {}) {

        this.removeGPX(path, { preserveFocus: true });

        const trackPresentationVisible = this.#isTrackPresentationVisible(path);
        const trackLayerGroup = L.layerGroup();

        if (trackPresentationVisible) trackLayerGroup.addTo(this.map);
        const trackBounds = [];
        const trackStyle = style || this.mapConfig.trackStyle;
        const segments = [];
        const dayNightTrackGroups = [];

        result.tracks.forEach(track => {
            const trackPoints = this.trackDayNightEnabled
                ? track.segments.flatMap(segment => segment.points)
                : null;
            const trackDayNightColors = trackPoints
                ? resolveTrackDayNightColors(trackPoints)
                : null;
            let pointOffset = 0;
            const dayNightTrackSegments = [];

            track.segments.forEach(segment => {
                const segmentDayNightColors = trackDayNightColors?.slice(
                    pointOffset, pointOffset + segment.points.length
                ) ?? null;
                pointOffset += segment.points.length;
                const latLngs = segment.points.map(point => {
                    const latLng = [point.latitude, point.longitude];
                    trackBounds.push(latLng);
                    return latLng;
                });

                if (latLngs.length > 0) {
                    const mainLayer = L.polyline(latLngs, {
                        ...this.#presentationStyle(path, trackStyle),
                        renderer: this.trackRenderer,
                        trackBlend: true,
                        interactive: true,
                        bubblingMouseEvents: false,
                        gpxPath: path,
                        trackDayNightColors: this.trackDayNightEnabled
                            ? segmentDayNightColors
                            : null
                    }).addTo(trackLayerGroup);

                    mainLayer.on("click", event => {
                        const currentEntry = this.layers.get(path);
                        const isCurrentLayer = currentEntry?.segments.some(
                            currentSegment => currentSegment.mainLayer === mainLayer
                        );

                        if (!isCurrentLayer) {
                            return;
                        }

                        this.onTrackClick?.(path, event);
                    });

                    const segmentEntry = {
                        latLngs,
                        mainLayer,
                        points: segment.points,
                        dayNightColors: segmentDayNightColors,
                        dayNightColorsResolved: this.trackDayNightEnabled
                    };
                    segments.push(segmentEntry);
                    dayNightTrackSegments.push(segmentEntry);
                }
            });
            dayNightTrackGroups.push(dayNightTrackSegments);
        });

        this.layers.set(path, {
            trackLayerGroup,
            outlineLayerGroup: null,
            waypointLayerGroup: null,
            segments,
            trackBounds,
            normalStyle: { ...trackStyle },
            selectedMainStyle: null,
            selectedOutlineStyle: null,
            trackPresentationVisible,
            dayNightTrackGroups,
            color: trackStyle.color || trackStyle.lineColor || null,
            waypointCount: result.waypoints.length
        });

        if (options.showWaypoints) {
            this.addWaypoints(path, result);
        }
        if (trackPresentationVisible) this.onTrackPresentationChange?.();
    }

    addWaypoints(path, result) {

        const entry = this.layers.get(path);

        if (!entry || entry.waypointLayerGroup || result.waypoints.length === 0) {
            return;
        }

        const waypointLayerGroup = L.layerGroup().addTo(this.map);

        result.waypoints.forEach(waypoint => {
            L.marker([waypoint.latitude, waypoint.longitude])
                .addTo(waypointLayerGroup);
        });

        entry.waypointLayerGroup = waypointLayerGroup;
    }

    removeWaypoints(path) {

        const entry = this.layers.get(path);

        if (!entry?.waypointLayerGroup) {
            return;
        }

        entry.waypointLayerGroup.remove();
        entry.waypointLayerGroup = null;
    }

    removeGPX(path, { preserveFocus = false } = {}) {

        const entry = this.layers.get(path);

        if (!entry) {
            return;
        }

        if (this.selectedPath === path) {
            this.clearSelectionHighlight();
        }
        if (!preserveFocus && this.focusedPath === path) {
            this.setFocusedPath(null);
        }

        entry.trackLayerGroup.remove();
        entry.outlineLayerGroup?.remove();
        entry.waypointLayerGroup?.remove();
        this.layers.delete(path);
        if (entry.trackPresentationVisible) this.onTrackPresentationChange?.();
    }

    clear() {

        this.clearSelectionHighlight();
        this.focusedPath = null;

        this.layers.forEach(entry => {
            entry.trackLayerGroup.remove();
            entry.outlineLayerGroup?.remove();
            entry.waypointLayerGroup?.remove();
        });

        this.layers.clear();
        this.onTrackPresentationChange?.();
    }

    refocus() {

        this.#fitBounds(this.#allBounds());
    }

    refocusGPX(path) {

        const bounds = this.layers.get(path)?.trackBounds || [];

        if (bounds.length === 0) {
            return;
        }

        this.#fitBounds(bounds);
    }

    hasDisplay(path) {

        if (path !== undefined) {
            return this.layers.has(path);
        }

        return this.layers.size > 0;
    }

    getDisplayedPaths() {

        return [...this.layers.keys()];
    }

    getVisibleTrackSegments() {
        return [...this.layers.values()]
            .filter(entry => entry.trackPresentationVisible && entry.segments.length > 0)
            .map(entry => entry.segments);
    }

    addTrackOverlay(path, overlay) {
        const group = this.layers.get(path)?.trackLayerGroup;
        if (!group) return null;
        group.addLayer(overlay);
        return () => group.removeLayer(overlay);
    }

    getTrackDayNightEnabled() {

        return this.trackDayNightEnabled;
    }

    setTrackDayNightEnabled(enabled) {

        const next = enabled === true;
        if (next === this.trackDayNightEnabled) return false;

        this.trackDayNightEnabled = next;
        this.layers.forEach(entry => {
            entry.dayNightTrackGroups.forEach(trackSegments => {
                this.#resolveDayNightColors(trackSegments);
            });
            entry.segments.forEach(({ mainLayer, dayNightColors }) => {
                mainLayer.setStyle({
                    trackDayNightColors: next ? dayNightColors : null
                });
            });
        });

        return true;
    }

    getFocusedPath() {

        return this.focusedPath;
    }

    setFocusedPath(path) {

        const next = path ?? null;
        if (next && !this.layers.get(next)?.trackPresentationVisible) {
            return false;
        }
        if (next === this.focusedPath) return false;
        this.focusedPath = next;
        this.layers.forEach((entry, entryPath) => {
            const style = entryPath === this.selectedPath
                ? entry.selectedMainStyle : entry.normalStyle;
            entry.segments.forEach(({ mainLayer }) => {
                mainLayer.setStyle(this.#presentationStyle(entryPath, style));
            });
        });
        return true;
    }

    setTrackPresentationVisible(path, visible) {
        if (visible) {
            this.suppressedTrackPaths.delete(path);
        } else {
            this.suppressedTrackPaths.add(path);
        }

        return this.#applyTrackPresentationVisibility(path);
    }

    setTrackTimeVisible(path, visible) {

        if (visible) {
            this.timeHiddenTrackPaths.delete(path);
        } else {
            this.timeHiddenTrackPaths.add(path);
        }

        return this.#applyTrackPresentationVisibility(path);
    }

    clearTrackTimeVisibility() {

        if (this.timeHiddenTrackPaths.size === 0) return false;

        const paths = [...this.timeHiddenTrackPaths];
        this.timeHiddenTrackPaths.clear();
        paths.forEach(path => this.#applyTrackPresentationVisibility(path));
        return true;
    }

    #isTrackPresentationVisible(path) {

        return !this.suppressedTrackPaths.has(path) &&
            !this.timeHiddenTrackPaths.has(path);
    }

    #applyTrackPresentationVisibility(path) {

        const entry = this.layers.get(path);
        const nextVisible = this.#isTrackPresentationVisible(path);

        if (!entry || entry.trackPresentationVisible === nextVisible) {
            return false;
        }

        entry.trackPresentationVisible = nextVisible;

        if (nextVisible) {
            entry.trackLayerGroup.addTo(this.map);
            entry.outlineLayerGroup?.addTo(this.map);
            if (path === this.selectedPath) {
                entry.segments.forEach(({ mainLayer }) => {
                    mainLayer.bringToFront();
                });
            }
        } else {
            entry.trackLayerGroup.remove();
            entry.outlineLayerGroup?.remove();
        }

        this.onTrackPresentationChange?.();
        return true;
    }

    updateTrackWeights(weight) {

        if (!Number.isFinite(weight) || weight <= 0) {
            return 0;
        }

        const selectedWeight = weight + (
            this.mapConfig.trackStyle.selectedWeightOffset || 3
        );

        return this.updateTrackStyles({
            normalWeight: weight,
            selectedMainWeight: selectedWeight,
            outlineWeight: selectedWeight + (
                this.mapConfig.trackStyle.outlineWeightOffset || 2
            )
        });
    }

    updateTrackStyles({
        normalWeight,
        selectedMainWeight,
        outlineWeight
    } = {}) {

        if (
            !this.#isValidWeight(normalWeight) ||
            !this.#isValidWeight(selectedMainWeight) ||
            !this.#isValidWeight(outlineWeight)
        ) {
            return 0;
        }

        let updatedCount = 0;

        this.layers.forEach((entry, path) => {
            const isSelected = path === this.selectedPath;

            entry.normalStyle.weight = normalWeight;

            entry.segments.forEach(({ mainLayer }) => {
                mainLayer.setStyle({
                    weight: isSelected ? selectedMainWeight : normalWeight
                });
                updatedCount += 1;
            });

            if (!isSelected) {
                return;
            }

            entry.selectedMainStyle.weight = selectedMainWeight;
            entry.selectedOutlineStyle.weight = outlineWeight;
            entry.outlineLayerGroup?.eachLayer(layer => {
                layer.setStyle({ weight: outlineWeight });
                updatedCount += 1;
            });
        });

        return updatedCount;
    }

    updateTrackColor(path, {
        normalStyle,
        selectedMainStyle,
        selectedOutlineStyle
    } = {}) {

        const entry = this.layers.get(path);

        if (
            !entry ||
            typeof normalStyle?.color !== "string" ||
            normalStyle.color.length === 0 ||
            (path === this.selectedPath &&
                (!selectedMainStyle || !selectedOutlineStyle))
        ) {
            return 0;
        }

        const isSelected = path === this.selectedPath;

        entry.normalStyle = { ...normalStyle };
        entry.color = normalStyle.color;

        if (isSelected && selectedMainStyle && selectedOutlineStyle) {
            entry.selectedMainStyle = { ...selectedMainStyle };
            entry.selectedOutlineStyle = {
                ...selectedOutlineStyle,
                interactive: false
            };
        }

        entry.segments.forEach(({ mainLayer }) => {
            mainLayer.setStyle(this.#presentationStyle(path,
                isSelected ? entry.selectedMainStyle : entry.normalStyle));
        });

        if (isSelected) {
            entry.outlineLayerGroup?.eachLayer(layer => {
                layer.setStyle(entry.selectedOutlineStyle);
            });
        }

        return entry.segments.length;
    }

    setSelectedPath(path, selectedMainStyle, selectedOutlineStyle) {

        if (path === this.selectedPath) {
            return false;
        }

        const entry = this.layers.get(path);

        if (!entry) {
            return false;
        }

        this.clearSelectionHighlight();

        entry.selectedMainStyle = { ...selectedMainStyle };
        entry.selectedOutlineStyle = {
            ...selectedOutlineStyle,
            interactive: false
        };
        entry.outlineLayerGroup = L.layerGroup();

        if (entry.trackPresentationVisible) {
            entry.outlineLayerGroup.addTo(this.map);
        }

        entry.segments.forEach(({ latLngs, mainLayer }) => {
            L.polyline(latLngs, {
                ...entry.selectedOutlineStyle,
                renderer: this.trackRenderer,
                interactive: false,
                bubblingMouseEvents: false
            }).addTo(entry.outlineLayerGroup);
            mainLayer.options.trackBlend = false;
            mainLayer.setStyle(this.#presentationStyle(path,
                entry.selectedMainStyle));
            if (entry.trackPresentationVisible) {
                mainLayer.bringToFront();
            }
        });

        this.selectedPath = path;

        return true;
    }

    clearSelectionHighlight() {

        const entry = this.layers.get(this.selectedPath);

        if (!entry) {
            this.selectedPath = null;
            return false;
        }

        entry.outlineLayerGroup?.remove();
        entry.outlineLayerGroup = null;
        entry.segments.forEach(({ mainLayer }) => {
            mainLayer.options.trackBlend = true;
            mainLayer.setStyle(this.#presentationStyle(this.selectedPath,
                entry.normalStyle));
        });
        entry.selectedMainStyle = null;
        entry.selectedOutlineStyle = null;
        this.selectedPath = null;

        return true;
    }

    #presentationStyle(path, style) {

        if (!this.focusedPath || path === this.focusedPath) return style;
        return { ...style, opacity: Math.min(style.opacity ?? 1,
            UNFOCUSED_OPACITY) };
    }

    #resolveDayNightColors(trackSegments) {

        if (!this.trackDayNightEnabled || trackSegments.length === 0 ||
            trackSegments.every(segment => segment.dayNightColorsResolved)) {
            return;
        }

        const points = trackSegments.flatMap(segment => segment.points);
        const colors = resolveTrackDayNightColors(points);
        let offset = 0;

        trackSegments.forEach(segment => {
            segment.dayNightColors = colors?.slice(
                offset, offset + segment.points.length
            ) ?? null;
            segment.dayNightColorsResolved = true;
            offset += segment.points.length;
        });
    }

    #isValidWeight(weight) {

        return Number.isFinite(weight) && weight > 0;
    }

    #allBounds() {

        return [...this.layers.values()].flatMap(entry => entry.trackBounds);
    }

    #fitBounds(bounds) {

        if (bounds.length >= 2) {
            this.map.fitBounds(bounds, { padding: FIT_PADDING });
            return;
        }

        if (bounds.length === 1) {
            this.map.setView(bounds[0], this.mapConfig.singlePointZoom);
            return;
        }

        this.map.setView(
            [
                this.mapConfig.center.latitude,
                this.mapConfig.center.longitude
            ],
            this.mapConfig.initialZoom
        );
    }
}
