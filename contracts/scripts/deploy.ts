import { ethers, network } from "hardhat";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log(`Deploying VeilBookDarkPool on ${network.name} (chainId: ${network.config.chainId})...`);
  console.log(`Deployer: ${deployer.address}`);

  const Factory = await ethers.getContractFactory("VeilBookDarkPool");
  const darkPool = await Factory.deploy();
  await darkPool.waitForDeployment();

  const address = await darkPool.getAddress();
  console.log(`VeilBookDarkPool deployed at: ${address}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
