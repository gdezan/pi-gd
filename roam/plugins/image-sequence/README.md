# Image sequence

Images in the transcript: the image files an answer names show in the answer itself, and the agent can put related
images from different tool calls beside its answer as one labeled sequence, to compare two and open each one's source.

## Images in an answer

An image file that an answer names shows in the answer itself, right after the line that names it. It works for every
model, whatever way the answer writes the file:

- a Markdown image: `![Before](/tmp/shots/before.png)`
- a link, also to a `file:` URL: `[before.png](file:///tmp/shots/before.png)`
- a path in backticks, full or in the conversation's folder: `` `shots/before.png` ``
- a full path in the text: `/tmp/shots/before.png`

PNG, JPEG, WebP, GIF, AVIF, BMP and SVG files show. Paths in code blocks and web addresses do not. A file is read as
the person who looks, and one that is gone or that they may not open shows nothing. A press opens the image full size,
among the answer's other images, to compare two and step through them.

Pi Roam has no part inside an answer's text, so the row under each finished answer reads its Markdown and puts the
images into the answer's page elements. Should the answer be drawn with other lines than its Markdown has (raw HTML
blocks, for one), its images go after its text instead.

## Sequences

Related images from different tool calls, side by side with the answer they support. The agent names them, in order and
each with a label, right before it answers: a before screenshot, a generated design, a test result.

- **The card**: every image as a thumbnail with its label, the call or message it came from and its file.
- **Compare**: two images next to each other, fitted or at their own pixels. At full size both sides scroll together.
  Press an image in the strip to put it on the chosen side.
- **Step**: the arrows, the arrow keys or the strip go through the rest, one at a time or as one side of a pair.
- **Source**: a call opens in Steps, at that call. A message opens where it was sent. A file opens in Pi's viewer.
  The card then offers "Back to" the image you left. The review opens as it was, at the same region at full size.

Images the agent did not name stay out. Each image loads by itself, so one that cannot be read says why and the others
still show.

## Where an image comes from

The plugin reads the conversation's saved entries and never guesses:

| Image | Its bytes | Its source |
| --- | --- | --- |
| A file the agent read with `read` | Kept in the conversation, also when the file changes later | That call |
| Another file | The file, read as the person who looks | The first call that names it since it last changed |
| A picture a script showed | Kept in the conversation | The script's call |
| A picture `generate_images` wrote | The file | The script's call |
| A picture sent with a message | Kept in the conversation | The message |

A file no call names shows "No source call found". One that changed after the sequence was made shows "File changed since".

## Agent tools

An answer's images need no tool: the agent writes the path, and nothing about them can be changed.

| Tool | What a person does instead |
| --- | --- |
| `show_image_sequence` | Nothing: only the agent makes a sequence. Its result says which images were found, and from what |
| `list_conversation_images` | Looks through the transcript. Lists the images and image files, older calls too |

Which image is open, the pair and the size belong to each person's own view, so they have no tool.

## Limits

- An answer's images follow the transcript's page elements. A Pi Roam update that draws answers differently can put
  them after the text, or leave them out, until this plugin follows it.
- Only the row under an answer can be replaced, by one plugin at a time. Another plugin that replaces it too turns
  answer images off.
- A script cannot show a sequence: Pi Roam keeps no details for a script's calls, and the card is drawn from them.
- A source is the call as a whole. A script that showed several pictures is the source of each.
- A call that names a file only through a pattern or a variable is not found.
- The search goes back 5,000 entries, and the list stops at 40 images.
- The position is kept until the page is loaded again.
