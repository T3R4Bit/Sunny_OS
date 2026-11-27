"""Money, read-only.

Hard rule: nothing in this package moves money, places orders or changes an account. Adapters
expose read methods only, the router has GET routes only, outbound requests are GET only, and no
file or table is written. ``tests/test_money_readonly.py`` enforces this.
"""
