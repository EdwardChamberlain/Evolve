"""The workbench: what it shows, how it is stored, and the service that serves it.

- ``payload``: the data a page shows, as one JSON document
- ``snapshot``: a page and its data in a single file that opens without a server
- ``state``: which builds, views and settings each project has published
- ``service``: the loopback web service
- ``revisions``: the list of revisions, whatever they are stored in
- ``media``: converts models and draws comparison pictures

The pages themselves are built from ``frontend/`` into ``dist/``. Importing this
package loads no CAD libraries, and nothing here runs model code.
"""


class ViewerUnavailable(RuntimeError):
    """The viewer cannot be used now; the message says what to do."""
