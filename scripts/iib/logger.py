"""IRIS: upstream wrote log.log, with file paths in it, wherever it was started. Its messages now go nowhere unless a handler asks for them."""
import logging

logger = logging.getLogger(__name__)
logger.addHandler(logging.NullHandler())
logger.propagate = False
