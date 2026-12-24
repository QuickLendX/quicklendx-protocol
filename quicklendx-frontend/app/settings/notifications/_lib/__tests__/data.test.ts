import { apiClient } from "@/app/lib/api-client";
import { unsubscribeFromEmails } from "../data";

jest.mock("@/app/lib/api-client", () => ({
  apiClient: { post: jest.fn() },
}));

const mockPost = apiClient.post as jest.Mock;

describe("unsubscribeFromEmails", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("posts once and returns the successful unsubscribe response", async () => {
    const response = {
      success: true as const,
      email_enabled: false as const,
      message: "Successfully unsubscribed from email notifications",
    };
    mockPost.mockResolvedValue(response);

    await expect(
      unsubscribeFromEmails("user/id", "signed token")
    ).resolves.toEqual(response);

    expect(mockPost).toHaveBeenCalledWith(
      "/notifications/unsubscribe/user%2Fid?token=signed%20token",
      undefined,
      { retry: false }
    );
  });

  it("surfaces an invalid-token 403 without retrying", async () => {
    const error = Object.assign(
      new Error("Invalid or missing unsubscribe token"),
      {
        status: 403,
        code: "INVALID_UNSUBSCRIBE_TOKEN",
      }
    );
    mockPost.mockRejectedValue(error);

    await expect(unsubscribeFromEmails("user-id", "invalid")).rejects.toBe(
      error
    );
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost).toHaveBeenCalledWith(
      "/notifications/unsubscribe/user-id?token=invalid",
      undefined,
      { retry: false }
    );
  });
});
