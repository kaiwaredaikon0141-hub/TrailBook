/** Groups Track utilities without controlling the availability of each tool. */
export default class TrackToolsPanel {
    constructor(documentTarget = globalThis.document) {
        this.element = documentTarget.createElement("details");
        this.element.className = "track-tools-disclosure";
        this.element.innerHTML = `
            <summary class="track-tools-summary">Track Tools</summary>
            <div class="track-tools-content"></div>
        `;
        this.content = this.element.querySelector(".track-tools-content");
    }
}
