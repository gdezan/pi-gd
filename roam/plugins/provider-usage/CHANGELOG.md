# Changelog

## [0.1.0]

- Provider usage is a plugin of its own, no longer a piece of gd-ui. Its saved data, sign-ins and the `limits` and
  `refresh` tools stay. Without gd-ui, or with its Sidebar piece off, its button stands in the title bar.
- A conversation a usage or rate limit stops has a shelf on its message box: when the limit resets, **Resume at reset**
  and **Cancel**, and, unfolded, the provider's limits and other models to continue on.
- The transcript shows one calm notice for a limit, not a red one for each try.
- What is left for a model counts only the limits that apply to it.
- **Resume after usage limits** in Settings continues every such conversation, subagents too, once its limit resets.
- New agent tools: `get_usage`, `recovery_status`, `set_auto_resume_default`, `arm_auto_resume`,
  `cancel_auto_resume` and `resume_now`. `recovery_status` also answers each conversation of the agent's session that a
  limit stopped, with the failure and its reset. `resume_now` continues one now, also on another model.
