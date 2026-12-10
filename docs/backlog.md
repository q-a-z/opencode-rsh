# Backlog

## KalFactory as an optional mode

**Status:** deferred; implementation approach to be decided later.

Add an optional Factory mode to rsh2, informed by [KalFactory Core](https://github.com/Kalmantic/KalFactory-core), [KalFactory Plugins](https://github.com/Kalmantic/KalFactory-plugins), and the [OpenFactoryAI workflow](https://openfactoryai.co/#how-it-works).

Decision needed before implementation:

1. Run the original KalFactory Core and Plugins as a separate local service launched from rsh2. This retains their workflow but has separate agent configuration, sessions, and state.
2. Implement a native Factory mode on the rsh2 gateway, sharing its models, projects, and sessions. This requires adapting the planning, Maker/Checker orchestration, isolated worktrees, review, verification, and recovery logic.

The KalFactory plugin depends on Core's host SDK and cannot be loaded directly by Rune's plugin host. No approach has been selected and no implementation is scheduled.
