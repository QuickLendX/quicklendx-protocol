#[cfg(feature = "legacy-tests")]
mod duplicate_bid_test;
#[cfg(feature = "legacy-tests")]
mod test_analytics;
#[cfg(feature = "legacy-tests")]
mod test_analytics_export_query;
#[cfg(feature = "legacy-tests")]
mod test_bid_placement_withdrawal;
#[cfg(feature = "legacy-tests")]
mod test_business_report_consistency;
#[cfg(feature = "legacy-tests")]
mod test_get_invoice_bid;
#[cfg(test)]
use crate::{QuickLendXContract, QuickLendXContractClient};

#[cfg(feature = "legacy-tests")]
mod test_investment_queries;
#[cfg(feature = "legacy-tests")]
mod test_invoice_categories;
#[cfg(feature = "legacy-tests")]
mod test_invoice_metadata;
#[cfg(feature = "legacy-tests")]
mod test_invoice_status;
#[cfg(feature = "legacy-tests")]
mod test_status_consistency;
