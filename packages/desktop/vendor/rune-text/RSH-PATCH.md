# RSH weight-dependent system fonts

The production crate comes from Rune revision `61e2be012d9848d37f51b50d3eeb9d0fa9f784a8`. Cargo keeps the other Rune dependencies on that same git revision. Upstream tests are omitted from this dependency copy.

RSH uses the macOS System Font below weight 600 and Arial from weight 600 onward when the SFNS + Arial Bold preset is selected. The local changes apply the family choice in plain and rich shaping, in weight overrides on rich spans, and when resolving metrics. Other font presets and platforms retain the upstream behavior. The fonts are discovered on macOS at runtime.
