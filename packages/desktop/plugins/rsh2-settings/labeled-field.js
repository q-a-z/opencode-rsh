const ui = require("@opencode/ui");

// The field's label is its accessible name. Render it beside the control as well.
exports.field = (props) => ui.col({ w: "full", gap: 4 }, [
    ui.text(props.label, { wrap: true }),
    ui.field(props),
]);

exports.select = (props) => ui.col({ w: "full", gap: 4 }, [
    ui.text(props.label, { wrap: true }),
    ui.select(props),
]);
