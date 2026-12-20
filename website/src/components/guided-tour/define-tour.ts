import type { Alignment, Side } from "driver.js";

export interface GuidedTourStep {
    id: string;
    target: string;
    titleKey: string;
    descriptionKey: string;
    /** Optional tab key that must be active before spotlighting this step. */
    tab?: string;
    side?: Side;
    align?: Alignment;
}

export interface GuidedTourDefinition {
    id: string;
    labelKey: string;
    steps: readonly GuidedTourStep[];
}

export type GuidedTourStepSpec =
    | string
    | {
          id: string;
          /** Explicit `data-guided-tour` value when the target is shared across views. */
          target?: string;
          /** Copy key under `<copy>` instead of `<scope>.<id>`. */
          copy?: string;
          /** Optional tab key required for this step's target to be mounted. */
          tab?: string;
          side?: Side;
          align?: Alignment;
      };

function kebab(value: string): string {
    return value.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/**
 * Generates the `data-guided-tour` attribute value for one step:
 * `tourTarget("home", "uploadZone")` -> `"home-upload-zone"`.
 */
export function tourTarget(scope: string, id: string): string {
    return `${kebab(scope)}-${kebab(id)}`;
}

/**
 * Defines a typed guided tour whose copy lives under `<scope>` in `tour-copy.ts`.
 * Steps are listed in reading order; ineligible or unavailable targets are skipped automatically.
 */
export function defineTour(scope: string, steps: readonly GuidedTourStepSpec[]): GuidedTourDefinition {
    return {
        id: kebab(scope),
        labelKey: `${scope}.label`,
        steps: steps.map((spec) => {
            const { id, target, copy, tab, side, align } = typeof spec === "string" ? ({ id: spec } as Exclude<GuidedTourStepSpec, string>) : spec;
            const copyKey = copy ?? `${scope}.${id}`;

            return {
                id,
                target: `[data-guided-tour="${target ?? tourTarget(scope, id)}"]`,
                titleKey: `${copyKey}.title`,
                descriptionKey: `${copyKey}.description`,
                tab,
                side,
                align,
            };
        }),
    };
}
