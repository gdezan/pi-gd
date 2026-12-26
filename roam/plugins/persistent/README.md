# Persistent reasoning

Choose **GPT-6.3 Astra** under OpenAI with **Sign in with ChatGPT**. In the gd-ui composer choose **Persistent** after **max** in the thinking menu. Choosing any ordinary level turns it off. Persistent can use more of your subscription quota.

The start screen remembers one choice for the next matching session by that person in that workspace. In a session each conversation has its own choice. A model change through the picker clears it. Pi keeps the regular thinking level for compaction and for when Persistent is turned off.

## Agent tools

- `gdezan__persistent__mode__status({})` reads availability, the selection and the underlying model and ordinary level in this conversation.
- `gdezan__persistent__mode__configure({on: true})` selects Persistent. `on: false` restores the ordinary level. Changes apply on the next model request.
- `gdezan__persistent__mode__next({})` reads the pending start screen choice for the person who started this turn, in the session's parent workspace. `on: true` sets it to the current Astra selection. `on: false` clears it. It does not change the conversation.

`status` and `configure` also return `lastRequest`. This is the latest Astra request prepared in this conversation since the worker started, not an acknowledgement from OpenAI. A deadline with effort `disabled` identifies Persistent. No prompts, answers or credentials are kept for this check.

## Limits

This uses [Codex's ChatGPT effort encoding](https://github.com/openai/codex/blob/rust-v0.178.0/codex-rs/protocol/src/openai_models/reasoning_effort.rs#L36) and supplies instructions and time reminders locally. Each turn has a 24-hour window, including tool calls. It can finish sooner. It does not start another run after an answer, bypass limits or change permissions. The [Responses API beta](https://developers.openai.com/api/docs/guides/persistent-reasoning) for API keys uses a different protocol. API keys, Radius and other models are not eligible. Pi's built-in session settings and commands only know ordinary thinking levels.

Pi's separate Change model command bypasses the picker. A different provider, model or level does not use the saved choice. Returning to the exact saved choice through that command can reactivate it.

## Verification

From `roam/` run `npm test -- plugins/persistent/test/agent.test.ts` for the worker test. For the browser test set `CHROMIUM_BIN` to Chrome and run `PI_ROAM_BROWSER_TESTS=1 npm test -- plugins/persistent/test/page.test.ts`. Both use a synthetic subscription. For a live test use a disposable GPT-6.3 Astra conversation signed in with ChatGPT. Call `configure({on:true})`, `status({})`, `configure({on:false})` and `status({})` in four separate model steps. Check for two consecutive Persistent requests with the same deadline, then the original effort with no deadline.
