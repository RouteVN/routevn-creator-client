# Tutorial Videos

The Tutorials page and the help button's Video Tutorial play videos from the
RouteVN YouTube channel. The app does not read YouTube to find them: the list is
in `src/internal/tutorialVideos.json`, so a new video appears in the app only
after it is added there.

## Playlist

The Mobile folder follows the RouteVN Mobile Tutorials playlist:

<https://www.youtube.com/playlist?list=PLM_YaF7mM2S0>

It also has Make Visual Novels From Your Phone, which is not in the playlist.
The Desktop folder does not follow a playlist.

## Adding New Videos

1. Compare the playlist with the `mobile` folder in
   `src/internal/tutorialVideos.json`.
2. Add each missing video at the end of the folder, in the playlist's order.
   `youtubeId` is the `v` value in the video's URL. `title` is its YouTube title
   without the " - RouteVN Tutorial" ending. Titles are not translated.
3. Check that each video is public and can be embedded. The app plays videos in
   an embedded player where it can, and opens them on YouTube elsewhere.
4. Add the new ids and titles to the playlist test in
   `tests/tutorials/tutorials.test.js`. The test does not read YouTube, so its
   list has to be updated by hand.

## Help Button

`pageVideos` in the same file sets the video that the help button offers on a
page, by route pattern, with one for the `desktop` layout and one for `mobile`
(phones and tablets). Both can be the same video, and each must also be in one
of the folders. On a page without an entry, the help menu has no Video Tutorial.
