from app.services.verification.verifier import _close_figure


def test_nearby_measurements_count_as_disputed():
    assert _close_figure("The Nile stretches about 6,650 km (4,132 miles).", "At 7,088 kilometers (4,404 mi) long")
    assert _close_figure("Everest is 8,849 m tall.", "Its height is 8,848 m")


def test_clear_errors_and_exact_facts_stay_wrong():
    assert not _close_figure("The Nile is 300 km long.", "At 7,088 kilometers long")
    assert not _close_figure("Einstein published it in 1915.", "It was published in 1916.")
    assert not _close_figure("Earth has two moons.", "Earth has 1 natural satellite")
    assert not _close_figure("It is 6,650 km long.", "It is 6,650 km long.")
