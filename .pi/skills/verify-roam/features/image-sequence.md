# Image comparison

Review related images in order and open the call or file each came from.

## Sub-features

- `compare`: Compare images and follow their sources.
- `mobile`: Return from a source on a phone.
- `identity`: Recover an earlier image after overwrite.
- `answer`: Show the images an answer names after the line that names each.

## How to get to it (user POV)

The agent calls `list_conversation_images` then `show_image_sequence`. Select a thumbnail, compare two images or open a source beside the answer.
For `answer`, the agent writes image paths in its answer: a `file:` link, a path in backticks or a Markdown image.

## Driving it with Pi Roam

Preconditions: The fixture creates images in several tool calls, including a file that changes between reads.

- **compare.** `"$v" ui image-sequence/page "reviews three calls"` — Check labels, ordered images and the source that opens.
- **mobile.** `"$v" ui image-sequence/page "fits a phone"` — Check the comparison is reachable again.
- **answer.** `"$v" ui image-sequence/page "draws the images an answer names"` — Check each list item ends with its images, a missing file leaves nothing, and a press opens the review. Phone: `"draws an answer's images on a phone"`.
- **identity.** `"$v" run image-sequence/agent "keeps what was read apart"` — Compare the two image references rather than only the current path.

## Gotchas

An overwritten path identifies the newest file. Answer images find their line by counting the answer's text elements; a raw HTML block in the answer moves them after the text. Use the earlier image id for historical proof.
