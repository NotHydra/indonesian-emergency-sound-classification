import { defineTour, GuidedTourDefinition } from "./define-tour";

export const NO_GUIDED_TOUR: GuidedTourDefinition = {
    id: "none",
    labelKey: "ui.pageGuide",
    steps: [],
};

export const HOME_GUIDED_TOUR: GuidedTourDefinition = defineTour("home", [
    { id: "intro", side: "bottom", align: "center" },
    { id: "tabs", side: "bottom", align: "center" },
    { id: "uploadZone", tab: "upload", side: "bottom", align: "center" },
    { id: "samples", tab: "upload", side: "top", align: "center" },
    { id: "recordPanel", tab: "record", side: "bottom", align: "center" },
    { id: "analyzeButton", side: "top", align: "center" },
]);
