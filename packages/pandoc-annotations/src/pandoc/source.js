// annotations.md, written here by `make annotations`.

// cspell:disable

export const SOURCE = `# Pandoc's classes and attributes

<!-- cspell:ignore alertblock allowdisplaybreaks allowframebreaks exampleblock frameoptions -->
<!-- cspell:ignore containsverbatim ename evalue nocase noframenumbering nonincremental -->
<!-- cspell:ignore onlytextwidth singleslide totalwidth -->

The ones Pandoc itself gives a meaning to, from its
[manual](https://pandoc.org/MANUAL.html) and what it reads and writes besides,
annotated as a project annotates its own. They are the lowest layer.

After a change, run \`make annotations\`.

## Elements, whatever their class

<!--
@element image
@attr width - Such as \`50%\` or \`8cm\`; pixels, with no unit.
@attr height - Such as \`50%\` or \`8cm\`; pixels, with no unit.
@attr alt - What the image shows, where its caption doesn't say.
@attr latex-placement - Where LaTeX may put the figure, as in \`ht\`.
@attr external - \`1\` leaves the image a link where others are embedded, as in EPUB.
@attr object-style - An object style's name, in InDesign.
@attr page - Which page of a PDF to show, in LaTeX.
@attr trim - How much to cut from the left, bottom, right and top, as in \`0 0 1cm 0\`, in LaTeX.
@attr clip - With any value, hides what \`trim\` cuts, in LaTeX.
-->

<!--
@element div, span
@attr lang - The text's language, such as \`en-GB\`.
@attr dir : "ltr" | "rtl" | "auto" - The text's direction.
-->

<!--
@element div, span, table, heading
@attr custom-style - A style's name, in Word and OpenDocument.
-->

<!--
@element heading
@attr epub:type - What part of a book a chapter is, such as \`prologue\`, in EPUB.
@attr background-image - A slide's background: an image's path.
@attr background-size - How a slide's background is fitted, as in CSS, in reveal.js.
@attr background-repeat - Whether a slide's background repeats, as in CSS, in reveal.js.
@attr background-color - A slide's background color, in reveal.js.
@attr transition - How a slide comes and goes, in reveal.js.
@attr transition-speed - The transition's speed, in reveal.js.
@attr frameoptions - Options for a slide's frame, as LaTeX has them, in beamer.
@attr label - A name for a slide, to show it again by, in beamer.
@attr fragile - How a slide with verbatim text is read, such as \`singleslide\`, in beamer.
@attr environment - The environment a \`fragile\` slide's text is in, in beamer.
@attr shrink - The least percentage to shrink a slide's text by, in beamer.
@attr allowframebreaks - How full a slide gets before it runs on, such as \`0.8\`, in beamer.
@attr allowdisplaybreaks - How readily a formula breaks across slides, from 0 to 4, in beamer.
-->

## Text

<!--
Text in small capitals.

@class smallcaps (span)
@see https://pandoc.org/MANUAL.html#small-caps
-->

<!--
Underlined text.

@class underline (span)
@see https://pandoc.org/MANUAL.html#underline
-->

<!--
@class ul : underline
-->

<!--
Highlighted text.

@class mark (span)
@see https://pandoc.org/MANUAL.html#highlighting
-->

<!--
Words that keep their case in a title, in a bibliography.

@class nocase (span)
@see https://pandoc.org/MANUAL.html#specifying-bibliographic-data
-->

## Headings

<!--
A heading left without a number when headings are numbered. \`{-}\` is the same.

@class unnumbered (heading)
@see https://pandoc.org/MANUAL.html#extension-header_attributes
-->

<!--
With \`unnumbered\`, a heading left out of the table of contents.

@class unlisted (heading)
@see https://pandoc.org/MANUAL.html#extension-header_attributes
-->

<!--
A heading where citation positions, such as "ibid.", start over.

@class reset-citation-positions (heading)
-->

## Code

<!--
A code block with its lines numbered.

@class numberLines (code)
@attr startFrom : integer = 1 - The first line's number.
@see https://pandoc.org/MANUAL.html#extension-fenced_code_attributes
-->

<!--
@class number-lines : numberLines
-->

<!--
A code block whose lines can be linked to, in HTML.

@class lineAnchors (code)
@see https://pandoc.org/MANUAL.html#extension-fenced_code_attributes
-->

<!--
@class line-anchors : lineAnchors
-->

<!--
With \`haskell\`, code written as a literate program's.

@class literate (code)
@see https://pandoc.org/MANUAL.html#literate-haskell-support
-->

## Images

<!--
An SVG image put into the page itself where files are embedded, in HTML.

@class inline-svg (image)
@see https://pandoc.org/MANUAL.html#option--embed-resources
-->

## Tables

<!--
A table that floats, in LaTeX: it has to fit on one page.

@class float (table)
@attr latex-placement - Where LaTeX may put it, as in \`ht\`.
-->

<!--
A table whose caption repeats on each page it runs over, in LaTeX.

@class repeat-caption (table)
-->

## Columns

<!--
Columns side by side, each a \`column\` div inside.

@class columns (div)
@attr align : "top" | "top-baseline" | "center" | "bottom" = top - How the columns line up, in beamer.
@attr totalwidth - The width of them all, in beamer.
@see https://pandoc.org/MANUAL.html#columns
-->

<!--
One of the columns in a \`columns\` div.

@class column (div)
@attr width - A share of the width, such as \`40%\`.
@attr align : columns.align - How it lines up with the others, in beamer.
@see https://pandoc.org/MANUAL.html#columns
-->

<!--
With \`columns\`, columns as wide together as the text, in beamer.

@class onlytextwidth (div)
@see https://pandoc.org/MANUAL.html#columns
-->

## Slides

<!--
Speaker notes: the audience doesn't see them.

@class notes (div)
@see https://pandoc.org/MANUAL.html#speaker-notes
-->

<!--
Lists shown one item at a time, in slides.

@class incremental (div)
@see https://pandoc.org/MANUAL.html#incremental-lists
-->

<!--
Lists shown all at once, in slides.

@class nonincremental (div)
@see https://pandoc.org/MANUAL.html#incremental-lists
-->

<!--
A slide left out of the show, in PowerPoint.

@class hidden (heading)
@see https://pandoc.org/MANUAL.html#hidden-slides-pptx
-->

<!--
A slide with verbatim text, in beamer.

@class fragile (heading)
@see https://pandoc.org/MANUAL.html#frame-attributes-in-beamer
-->

<!--
@class containsverbatim : fragile
-->

<!--
A slide that runs on into more where it overfills, in beamer.

@class allowframebreaks (heading)
@see https://pandoc.org/MANUAL.html#frame-attributes-in-beamer
-->

<!--
With \`allowframebreaks\`, a slide whose formulas can break, in beamer.

@class allowdisplaybreaks (heading)
@see https://pandoc.org/MANUAL.html#frame-attributes-in-beamer
-->

<!--
A slide with its text at the top, in beamer.

@class t (heading)
@see https://pandoc.org/MANUAL.html#frame-attributes-in-beamer
-->

<!--
A slide with its text in the middle, in beamer.

@class c (heading)
@see https://pandoc.org/MANUAL.html#frame-attributes-in-beamer
-->

<!--
A slide with its text at the bottom, in beamer.

@class b (heading)
@see https://pandoc.org/MANUAL.html#frame-attributes-in-beamer
-->

<!--
A slide with its text stretched to fill it, in beamer.

@class s (heading)
@see https://pandoc.org/MANUAL.html#frame-attributes-in-beamer
-->

<!--
A slide with no header, footer or sidebar, in beamer.

@class plain (heading)
@see https://pandoc.org/MANUAL.html#frame-attributes-in-beamer
-->

<!--
A slide with its text made small enough to fit, in beamer.

@class shrink (heading)
@see https://pandoc.org/MANUAL.html#frame-attributes-in-beamer
-->

<!--
A slide with the space between its parts closed up, in beamer.

@class squeeze (heading)
@see https://pandoc.org/MANUAL.html#frame-attributes-in-beamer
-->

<!--
A slide that stands out from the rest, in beamer themes that have it.

@class standout (heading)
@see https://pandoc.org/MANUAL.html#frame-attributes-in-beamer
-->

<!--
A slide left out of the count, in beamer.

@class noframenumbering (heading)
@see https://pandoc.org/MANUAL.html#frame-attributes-in-beamer
-->

<!--
An image alone in its paragraph that fills the slide, in reveal.js.

@class r-stretch (image)
@see https://pandoc.org/MANUAL.html#extension-implicit_figures
-->

<!--
A heading within a slide that starts an \`exampleblock\`, in beamer.

@class example (heading)
@see https://pandoc.org/MANUAL.html#structuring-the-slide-show
-->

<!--
A heading within a slide that starts an \`alertblock\`, in beamer.

@class alert (heading)
@see https://pandoc.org/MANUAL.html#structuring-the-slide-show
-->

## Jupyter notebooks

<!--
A notebook's cell.

@class cell (div)
@attr execution_count : integer - The cell's place in the order they ran.
@see https://pandoc.org/MANUAL.html#jupyter-notebooks
-->

<!--
With \`cell\`, a cell of text.

@class markdown (div)
@see https://pandoc.org/MANUAL.html#jupyter-notebooks
-->

<!--
With \`cell\`, a cell passed through as it is.

@class raw (div)
@attr format - The format it is in, such as \`text/html\`.
@attr raw_mimetype - The same, by another name.
@see https://pandoc.org/MANUAL.html#jupyter-notebooks
-->

<!--
A cell of code: a div with \`cell\`, or a code block on its own.

@class code (div, code)
@attr execution_count : integer - The cell's place in the order they ran.
@see https://pandoc.org/MANUAL.html#jupyter-notebooks
-->

<!--
The output of a cell of code, inside the cell.

@class output (div)
@attr execution_count : integer | "null" - The cell's place in the order they ran.
@see https://pandoc.org/MANUAL.html#jupyter-notebooks
-->

<!--
With \`output\`, what the code printed.

@class stream (div)
@see https://pandoc.org/MANUAL.html#jupyter-notebooks
-->

<!--
With \`stream\`, what was printed to standard output.

@class stdout (div)
@see https://pandoc.org/MANUAL.html#jupyter-notebooks
-->

<!--
With \`stream\`, what was printed to standard error.

@class stderr (div)
@see https://pandoc.org/MANUAL.html#jupyter-notebooks
-->

<!--
With \`output\`, the value the code gave.

@class execute_result (div)
@see https://pandoc.org/MANUAL.html#jupyter-notebooks
-->

<!--
With \`output\`, what the code displayed.

@class display_data (div)
@see https://pandoc.org/MANUAL.html#jupyter-notebooks
-->

<!--
With \`output\`, the error the code stopped at.

@class error (div)
@attr ename - The error's name.
@attr evalue - Its message.
@see https://pandoc.org/MANUAL.html#jupyter-notebooks
-->

## Tracked changes in Word

<!--
Inserted text.

@class insertion (span)
@attr author - Who made it.
@attr date - When it was made.
@see https://pandoc.org/MANUAL.html#option--track-changes
-->

<!--
Deleted text.

@class deletion (span)
@attr author - Who made it.
@attr date - When it was made.
@see https://pandoc.org/MANUAL.html#option--track-changes
-->

<!--
A comment, where the text it is about starts.

@class comment-start (span)
@attr comment-id - What its \`comment-end\` has too.
@attr author - Who made it.
@attr date - When it was made.
@see https://pandoc.org/MANUAL.html#option--track-changes
-->

<!--
Where the text a comment is about ends.

@class comment-end (span)
@attr comment-id - What its \`comment-start\` has too.
@see https://pandoc.org/MANUAL.html#option--track-changes
-->

<!--
An inserted paragraph break.

@class paragraph-insertion (span)
@attr author - Who made it.
@attr date - When it was made.
@see https://pandoc.org/MANUAL.html#option--track-changes
-->

<!--
A deleted paragraph break.

@class paragraph-deletion (span)
@attr author - Who made it.
@attr date - When it was made.
@see https://pandoc.org/MANUAL.html#option--track-changes
-->
`;
