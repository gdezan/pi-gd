# Image comparison

Review related images in order and open the call or file each came from.

## Sub-features

- `compare`: Compare images and follow their sources.
- `mobile`: Return from a source on a phone.
- `identity`: Recover an earlier image after overwrite.

## How to get to it (user POV)

The agent calls `list_conversation_images` then `show_image_sequence`. Select a thumbnail, compare two images or open a source beside the answer.

## Driving it with Pi Roam

Preconditions: The fixture creates images in several tool calls, including a file that changes between reads.

- **compare.** `"$v" ui image-sequence/page "reviews three calls"` — Check labels, ordered images and the source that opens.
- **mobile.** `"$v" ui image-sequence/page "fits a phone"` — Check the comparison is reachable again.
- **identity.** `"$v" run image-sequence/agent "keeps what was read apart"` — Compare the two image references rather than only the current path.

## Gotchas

An overwritten path identifies the newest file. Use the earlier image id for historical proof.
