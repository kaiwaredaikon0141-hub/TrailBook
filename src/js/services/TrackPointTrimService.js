import TrackPointMutationService from "./TrackPointMutationService.js";

/** Plans an ordered trim of the selected continuous segment, not the source. */
export default class TrackPointTrimService {
    constructor() {
        this.mutation = new TrackPointMutationService();
    }

    plan(session, identity, direction) {
        if (!["before", "after"].includes(direction)) {
            throw new TypeError("削除方向が不正です。");
        }
        const selected = this.mutation.normalizeIdentity(identity);
        const vertices = this.mutation.getSegmentVertices({
            source: session.source,
            retainedPointMasks: session.getRetainedPointMasks(),
            deletedPoints: session.getDeletedPoints(),
            addedPoints: session.getAddedPoints(),
            ...selected
        });
        const index = vertices.findIndex(vertex =>
            this.mutation.key(vertex.identity) === this.mutation.key(selected));
        if (index < 0) throw new Error("編集後のポイントを選択してください。");
        const removed = direction === "before"
            ? vertices.slice(0, index) : vertices.slice(index + 1);
        if (!removed.length) throw new Error("削除するポイントがありません。");
        if (vertices.length - removed.length < 2) {
            throw new Error("区間には2ポイント以上を残してください。");
        }
        const keys = new Set(removed.map(vertex => this.mutation.key(vertex.identity)));
        return {
            identity: selected,
            direction,
            count: removed.length,
            deletedPoints: this.mutation.normalizeDeletedPoints([
                ...session.getDeletedPoints(),
                ...removed.map(vertex => vertex.identity)
                    .filter(point => !this.mutation.isAddedIdentity(point))
            ]),
            addedPoints: session.getAddedPoints().filter(point =>
                !keys.has(this.mutation.key(point)))
        };
    }
}
