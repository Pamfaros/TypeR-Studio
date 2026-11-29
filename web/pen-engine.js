(function () {
    "use strict";

    class PenPath {

        constructor() {
            this.anchors = [];
            this.closed = false;
        }

        addAnchor(x, y) {
            if (!Number.isFinite(x) || !Number.isFinite(y)) {
                return null;
            }

            if (this.closed) {
                return null;
            }

            const anchor = {
                x,
                y,

                handleIn: { x, y },
                handleOut: { x, y },

                mode: "corner"
            };

            this.anchors.push(anchor);

            return anchor;
        }

        close() {

            if (this.anchors.length < 3) {
                return false;
            }

            this.closed = true;

            return true;
        }

        clear() {
            this.anchors = [];
            this.closed = false;
        }

        moveAnchor(index, x, y) {
            if (
                !Number.isInteger(index) ||
                index < 0 ||
                index >= this.anchors.length
            ) return null;

            if (!Number.isFinite(x) || !Number.isFinite(y)) {
                return null;
            }

            const current_anchor = this.anchors[index];
            const {x: old_x, y: old_y} = current_anchor;
            const delta_x = x - old_x;
            const delta_y = y - old_y;

            current_anchor.x += delta_x;
            current_anchor.y += delta_y;

            current_anchor.handleIn.x += delta_x;
            current_anchor.handleIn.y += delta_y;
            current_anchor.handleOut.x += delta_x;
            current_anchor.handleOut.y += delta_y;
            return true;
        }

        deleteAnchor(index) {
            if (
                !Number.isInteger(index) ||
                index < 0 ||
                index >= this.anchors.length
            ) return null;
            
            this.anchors.splice(index, 1);
            if (this.anchors.length < 3) this.closed = false;
            return true;
        }

        setHandle(index, side, x, y) {
            if (
                !Number.isInteger(index) ||
                index < 0 ||
                index >= this.anchors.length
            ) return null;

            if (!["In", "Out"].includes(side)) return null;
            if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

            const anchor = this.anchors[index];
            if (!["corner", "smooth", "symmetric"].includes(anchor.mode)) return null;
            
            const active = side === "In"
                ? anchor.handleIn
                : anchor.handleOut;

            const opposite = side === "In"
                ? anchor.handleOut
                : anchor.handleIn;
            
            const oppositeLength = Math.hypot(
                opposite.x - anchor.x,
                opposite.y - anchor.y
            );

            active.x = x;
            active.y = y;

            if (anchor.mode === "corner") return true;

            const vx = active.x - anchor.x;
            const vy = active.y - anchor.y;
            const magnitude = Math.hypot(vx, vy);

            if (magnitude === 0) {
                
                if (anchor.mode === "symmetric") {
                    opposite.x = anchor.x;
                    opposite.y = anchor.y;
                }
                
                return true;
            }

            const targetLength = anchor.mode === "symmetric" || oppositeLength === 0
                ? magnitude
                : oppositeLength;

            const ux = vx / magnitude;
            const uy = vy / magnitude;

            opposite.x = anchor.x - ux * targetLength;
            opposite.y = anchor.y - uy * targetLength;

            return true;
        }

    }

    window.TypeRPenEngine = Object.freeze({
        PenPath
    });

})();
