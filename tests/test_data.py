"""Unit tests for data preparation module."""

import pytest

from src.data import clean_and_prepare, split_data
from src.smoke import sample_data


@pytest.fixture
def sample_dataframe():
    """Create a minimal synthetic dataframe matching the charger schema."""
    return sample_data(5)


def test_clean_and_prepare_drops_id(sample_dataframe):
    """Test that ID column is dropped during preparation."""
    cleaned = clean_and_prepare(sample_dataframe)
    assert "id" not in cleaned.columns


def test_clean_and_prepare_no_missing_target(sample_dataframe):
    """Test that missing target rows are removed."""
    df_with_nan = sample_dataframe.copy()
    df_with_nan.loc[0, "cost_per_kwh_usd"] = None
    cleaned = clean_and_prepare(df_with_nan)
    assert len(cleaned) == len(sample_dataframe) - 1
    assert cleaned["cost_per_kwh_usd"].isna().sum() == 0


def test_split_data_ratio(sample_dataframe):
    """Test that split preserves specified ratio."""
    train_df, test_df = split_data(sample_dataframe, test_size=0.4, random_state=42)
    assert len(train_df) == 3
    assert len(test_df) == 2
