// Types for scene.js, for the TypeScript pages that import it.
type Segment = { type: string; length: number; size?: number; count?: number; rate?: number; surface?: { friction: number }; walls?: number }
type Course = { name: string; seed?: number; difficulty?: number; segments: Segment[]; time_limit_s?: number }

export function courseXml(course: Course & { finish_x: number }): { geoms: string[]; bodies: string[] }
export function sceneXml(course: Course & { finish_x: number }): string
export function completeCourse<C extends Course>(
  course: C,
): C & { difficulty: number; seed: number; finish_x: number; time_limit_s: number }
