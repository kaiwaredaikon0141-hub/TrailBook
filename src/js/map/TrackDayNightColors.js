const NIGHT_ELEVATION = -6;
const DAY_ELEVATION = 6;
const COLOR_STEPS = 32;

function clamp(value, minimum, maximum) {

    return Math.min(maximum, Math.max(minimum, value));
}

function smoothstep(value) {

    const clamped = clamp(value, 0, 1);

    return clamped * clamped * (3 - 2 * clamped);
}

function solarElevation(latitude, longitude, timestamp) {

    const date = new Date(timestamp);
    const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 0);
    const day = (timestamp - startOfYear) / 86400000;
    const hour = date.getUTCHours() + date.getUTCMinutes() / 60 +
        date.getUTCSeconds() / 3600;
    const gamma = 2 * Math.PI / 365 * (day - 1 + (hour - 12) / 24);
    const equationOfTime = 229.18 * (0.000075 +
        0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma) -
        0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
    const declination = 0.006918 - 0.399912 * Math.cos(gamma) +
        0.070257 * Math.sin(gamma) - 0.006758 * Math.cos(2 * gamma) +
        0.000907 * Math.sin(2 * gamma) - 0.002697 * Math.cos(3 * gamma) +
        0.00148 * Math.sin(3 * gamma);
    const solarMinutes = hour * 60 + equationOfTime + 4 * longitude;
    const hourAngle = (solarMinutes / 4 - 180) * Math.PI / 180;
    const latitudeRadians = latitude * Math.PI / 180;
    const elevation = Math.asin(
        Math.sin(latitudeRadians) * Math.sin(declination) +
        Math.cos(latitudeRadians) * Math.cos(declination) * Math.cos(hourAngle)
    );

    return elevation * 180 / Math.PI;
}

function colorForPoint(point) {

    const timestamp = typeof point?.time === "number"
        ? point.time
        : Date.parse(point?.time);

    if (
        !Number.isFinite(timestamp) ||
        !Number.isFinite(point?.latitude) ||
        !Number.isFinite(point?.longitude)
    ) {
        return null;
    }

    const daylight = smoothstep((solarElevation(
        point.latitude, point.longitude, timestamp
    ) - NIGHT_ELEVATION) / (DAY_ELEVATION - NIGHT_ELEVATION));
    const channel = Math.round(
        Math.round(daylight * COLOR_STEPS) / COLOR_STEPS * 255
    );

    return `rgb(${channel}, ${channel}, ${channel})`;
}

function distanceBetween(first, second) {

    if (!first || !second) return 0;

    const latitude = (first.latitude + second.latitude) / 2 * Math.PI / 180;
    const latitudeDelta = (second.latitude - first.latitude) * Math.PI / 180;
    const longitudeDelta = (second.longitude - first.longitude) * Math.PI / 180;

    return Math.hypot(latitudeDelta, longitudeDelta * Math.cos(latitude));
}

/**
 * Returns one display color per Track Point without modifying GPX data.
 * Missing/invalid point times inherit the nearest valid point's presentation.
 * A fully untimed Track returns null so its existing Folder color remains.
 */
export function resolveTrackDayNightColors(points) {

    if (!Array.isArray(points) || points.length === 0) return null;

    const colors = points.map(colorForPoint);
    const previous = new Array(points.length).fill(-1);
    const next = new Array(points.length).fill(-1);
    const distances = [0];
    for (let index = 1; index < points.length; index += 1) {
        distances.push(distances[index - 1] + distanceBetween(
            points[index - 1], points[index]
        ));
    }
    let nearest = -1;

    for (let index = 0; index < colors.length; index += 1) {
        if (colors[index]) nearest = index;
        previous[index] = nearest;
    }

    nearest = -1;
    for (let index = colors.length - 1; index >= 0; index -= 1) {
        if (colors[index]) nearest = index;
        next[index] = nearest;
    }

    if (previous.at(-1) === -1) return null;

    return colors.map((color, index) => {
        if (color) return color;
        const before = previous[index];
        const after = next[index];

        if (before === -1) return colors[after];
        if (after === -1) return colors[before];

        return distances[index] - distances[before] <=
            distances[after] - distances[index]
            ? colors[before]
            : colors[after];
    });
}
