# Questions

The agent asks you something and waits. Its questions show in a card above the message box, after affectUI's
[Decision Card](https://www.affectui.com/components/decision-card):

- One to eight questions in one card, with a pager. A lone question is sent with one press.
- Two to six numbered options each, with a line on what they mean and a mark on the recommended one. A question can
  take several picks, or have no options and take only text.
- Previews: small ones show as tiles side by side, larger ones beside the list for the option you point at. A fenced
  code block is colored.
- Every question has a line for your own words.
- What the agent says the questions rest on shows in the transcript, not in the card, and stays there with the answer.
- **Later** folds the card to one line. What you chose stays. **Dismiss** closes every question without an answer, and
  the agent hears that you did.

A new question takes the keyboard focus only from an empty message box. A message you send while a question waits
settles the question, and the agent reads your message instead. The Inbox lists the same questions, and the transcript
keeps each with its answer, in a short form.

| Key | What it does |
| --- | --- |
| `1` to `7` | Picks that option; the last number goes to your own words |
| Arrows, Home, End | Move between options; ← and → change the question when options are in a list |
| Enter | Picks; with several picks, goes on or sends |
| Space | Picks or unpicks |
| Any letter | Starts your own words |
| Escape | Folds the card |

**Answer the agent's question** in the command menu opens the card and moves the focus to it.

## Agent tools

| Tool | What it does |
| --- | --- |
| `ask_user_question` | Asks, and answers with every pick and the person's own words, or says that they dismissed the questions |

It is the model's own tool, not one for scripts: a script would run out of time while you think. The call sleeps while
the question is open, also across a restart, and Stop withdraws the question. It refuses questions with neither
`context` nor text before the call, because you can't read the agent's thinking.

`approval: true` marks a question that needs your yes to a destructive, costly or risky step. In the thread of a Chief
ticket the questions go to Chief, and one with this mark goes to you, on the ticket. The answer is a message from Chief. Everywhere else it changes nothing.

Pi Roam's own tools cover the rest: `pi__things__workspace__requests` lists a session's questions and
`pi__things__workspace__withdraw` takes one back.

## Limits

- Only a person can answer: Pi Roam lets no agent answer a request.
- A question waits 30 days at most.
- Pi Roam has no slot above the message box. `dock.tsx` puts the card into the element that holds the composer
  (`data-main-foot`, `data-composer`), and `questions.module.css` hides the transcript's own card meanwhile
  and its frame afterwards (`data-reveal-border`). If an update renames those, questions show in the transcript and the Inbox alone.
- While a question waits, Pi Roam shows the session as working.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
npm test -- "plugins/questions/test/*.test.ts"
```
