export interface XeroTrackingOption {
  trackingOptionId: string;
  name: string;
  status: string;
}

export interface XeroTrackingCategory {
  trackingCategoryId: string;
  name: string;
  status: string;
  options: XeroTrackingOption[];
}

export type XeroTrackingVerification =
  | {
      status: 'not-linked' | 'saved-only' | 'not-connected';
      message: string;
    }
  | {
      status: 'verified';
      message: string;
      categoryName: string;
      optionName: string;
    }
  | {
      status: 'mismatch';
      message: string;
    };

export function verifyAircraftTracking(
  formData: { xeroTrackingCategoryId: string; xeroTrackingCategoryName: string; xeroTrackingOptionId: string; xeroTrackingOptionName: string },
  xeroConnected: boolean | null,
  xeroTrackingCategories: XeroTrackingCategory[],
): XeroTrackingVerification {
    const categoryId = formData.xeroTrackingCategoryId.trim();
    const optionId = formData.xeroTrackingOptionId.trim();
    const categoryName = formData.xeroTrackingCategoryName.trim();
    const optionName = formData.xeroTrackingOptionName.trim();

    if (!categoryId && !optionId && !categoryName && !optionName) {
      return {
        status: 'not-linked',
        message: 'This aircraft is not linked to any Xero tracking category yet.',
      };
    }

    if (xeroConnected === false) {
      return {
        status: 'not-connected',
        message: 'Xero is not connected right now, so this link cannot be verified against live Xero data.',
      };
    }

    if (!categoryId || !optionId) {
      return {
        status: 'saved-only',
        message: 'A category or option name has been saved locally, but it has not been verified against a live Xero ID yet.',
      };
    }

    if (!xeroTrackingCategories.length) {
      return {
        status: 'saved-only',
        message: 'A Xero link is saved on this aircraft. Refresh Xero to verify it still exists and is active.',
      };
    }

    const matchingCategory = xeroTrackingCategories.find((category) =>
      category.trackingCategoryId === categoryId
    );

    if (!matchingCategory) {
      return {
        status: 'mismatch',
        message: `The saved Xero tracking category${categoryName ? ` "${categoryName}"` : ''} could not be found in Xero.`,
      };
    }

    if (String(matchingCategory.status || '').toUpperCase() !== 'ACTIVE') {
      return {
        status: 'mismatch',
        message: `The Xero tracking category "${matchingCategory.name}" exists but is not active.`,
      };
    }

    const matchingOption = (matchingCategory.options || []).find((option) =>
      option.trackingOptionId === optionId
    );

    if (!matchingOption) {
      return {
        status: 'mismatch',
        message: `The saved aircraft option${optionName ? ` "${optionName}"` : ''} could not be found in the Xero category "${matchingCategory.name}".`,
      };
    }

    if (String(matchingOption.status || '').toUpperCase() !== 'ACTIVE') {
      return {
        status: 'mismatch',
        message: `The Xero aircraft option "${matchingOption.name}" exists but is not active.`,
      };
    }

    return {
      status: 'verified',
      message: 'This aircraft link has been verified against the current live Xero tracking category and option.',
      categoryName: matchingCategory.name,
      optionName: matchingOption.name,
    };
}
