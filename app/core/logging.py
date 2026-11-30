import logging


def configure_logging() -> None:
    # httpx/httpcore log full request URLs at INFO, which would leak API keys
    # passed as query parameters (e.g. Google Fact Check). Keep them at WARNING.
    for noisy in ("httpx", "httpcore"):
        logging.getLogger(noisy).setLevel(logging.WARNING)

    root_logger = logging.getLogger()
    if root_logger.handlers:
        return
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
