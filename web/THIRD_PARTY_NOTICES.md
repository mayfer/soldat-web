# Third-party notices

This is an unofficial, community web port. It is not sponsored, endorsed, or
granted official status by Soldat, OpenSoldat, Michal Marcinkowski, or
Transhuman Design. No trademark rights are granted by the licenses below.

## OpenSoldat source

Behavior is ported and compared against OpenSoldat 1.8 revision
`967097b7623f6e8b24b3bc7ad10d97a9367a99f0` from
<https://github.com/soldat/soldat>. The source is licensed under the MIT
License:

Copyright 2020 Transhuman Design

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the “Software”), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Soldat base game content

Maps, graphics, animation data, fonts, configuration, and audio are loaded from
OpenSoldat base content tag `v0.2` at <https://github.com/opensoldat/base>.
Soldat and the file formats it produces are Copyright © 2001–2018 Michal
Marcinkowski. The base repository licenses its content under
[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).

The web runtime serves and decodes those files but does not vendor them in this
repository. This port changes their presentation by translating the native
renderer and simulation to browser APIs; it does not imply endorsement by the
licensor.

## WebTransport implementation

The optional `@fails-components/webtransport` and
`@fails-components/webtransport-transport-http3-quiche` dependencies are
distributed under the BSD 3-Clause License. Their HTTP/3 transport incorporates
Chromium QUICHE and retains the upstream notices shipped with the package.
