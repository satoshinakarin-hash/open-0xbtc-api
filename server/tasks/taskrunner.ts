import ExtensibleMongoDB from 'extensible-mongoose'

import DatabaseTasks from './database-tasks'
import MintEstimateTasks from './mint-estimate-tasks'
import ERC20DBExtension from '../dbextensions/ERC20DBExtensions'
import AssetHelper from '../lib/asset-helper'
import FileHelper from '../lib/file-helper'

let envmode = process.env.NODE_ENV ? process.env.NODE_ENV : 'development'

let serverConfigFile = FileHelper.readJSONFile('./server/serverconfig.json')
let serverConfig = serverConfigFile[envmode]

async function start(){
    console.log('server config: ', serverConfig)

    let mongoInterface = new ExtensibleMongoDB()
    await mongoInterface.init('open_0xbtc_api_'.concat(envmode))

    const erc20DBExtension = new ERC20DBExtension(mongoInterface)
    erc20DBExtension.bindModelsToDatabase()

    let contractAddress = AssetHelper.getMineableTokenAddressFromChainId(serverConfig.chainId)

    await DatabaseTasks.deleteDifficultyAndHashrateData(mongoInterface, contractAddress)

    await MintEstimateTasks.estimateDifficultyForAllMints(mongoInterface, contractAddress, 0)
    await MintEstimateTasks.estimateHashrateForAllMints(mongoInterface, contractAddress, 2)
}

start()